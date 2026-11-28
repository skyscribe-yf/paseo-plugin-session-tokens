import type { PluginHookContext } from "@getpaseo/plugin/server";
import type { SessionUsageEvent } from "../shared/usage";

/**
 * Wire label Paseo stamps on delegated agents, so a subagent can be walked back
 * to the session that spawned it.
 */
const PARENT_AGENT_LABEL = "paseo.parent-agent-id";

/** The slice of the daemon agent snapshot this tracker reads. */
export interface AgentSnapshotInput {
  id: string;
  provider: string;
  workspaceId?: string | null;
  status: string;
  updatedAt: string;
  title?: string | null;
  model?: string | null;
  labels?: Record<string, string> | null;
  archivedAt?: string | null;
  internal?: boolean;
  background?: boolean;
  activeTurn?: { turnId: string } | null;
  lastUsage?: {
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
    totalCostUsd?: number;
    contextWindowMaxTokens?: number;
    contextWindowUsedTokens?: number;
  } | null;
}

interface Totals {
  input: number;
  cached: number;
  output: number;
  cost: number;
}

interface AgentEntry {
  id: string;
  workspaceId: string | null;
  parentAgentId: string | null;
  provider: string;
  model: string | null;
  title: string | null;
  status: string;
  updatedAt: string;
  archivedAt: string | null;
  internal: boolean;
  background: boolean;
  /** Latest raw usage snapshot the daemon reported for this agent. */
  usage: AgentSnapshotInput["lastUsage"] | null;
  /** Session totals accumulated from observed turns. */
  totals: Totals;
  turns: number;
  activeTurnId: string | null;
  /** Usage snapshot when the active turn started; null while no turn runs. */
  turnStart: Totals | null;
}

const ZERO: Totals = { input: 0, cached: 0, output: 0, cost: 0 };

function totalsOf(usage: AgentSnapshotInput["lastUsage"]): Totals | null {
  if (!usage) return null;
  const input = usage.inputTokens ?? 0;
  const cached = usage.cachedInputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const cost = usage.totalCostUsd ?? 0;
  if (input + cached + output + cost <= 0) return null;
  return { input, cached, output, cost };
}

function totalTokens(totals: Totals): number {
  return totals.input + totals.cached + totals.output;
}

function readParentAgentId(labels: AgentSnapshotInput["labels"]): string | null {
  const value = labels?.[PARENT_AGENT_LABEL];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Accumulates per-session token usage from the daemon's agent stream.
 *
 * Providers disagree on what a usage snapshot means: pi, Claude, OpenCode and
 * ACP agents such as Command Code report cumulative session totals, while Codex
 * and most ACP agents report the last turn only. Both shapes are handled here:
 * a turn's contribution is the delta of the snapshot when it grew (cumulative
 * reporters) and the whole snapshot when it shrank or matches the context
 * window occupancy (per-turn reporters, whose turn tokens equal the context
 * they filled).
 */
export class UsageTracker {
  private readonly agents = new Map<string, AgentEntry>();
  private readonly listeners = new Map<string, Set<(event: SessionUsageEvent) => void>>();
  private readonly lastPushed = new Map<string, string>();
  private started = false;
  private stopStream: (() => void) | null = null;
  private stopListener: (() => void) | null = null;

  /**
   * Follows every agent on the daemon once a client watches an agent. The
   * daemon only hands the Paseo API to handlers, so the stream starts lazily
   * here and lives until the plugin stops.
   *
   * `agents.subscribe` only registers a listener; the event feed itself comes
   * from an agents list opened with `subscribe`, which also carries the first
   * snapshot of every agent.
   */
  start(paseo: PluginHookContext["paseo"]): void {
    if (this.started) return;
    this.started = true;
    this.stopListener = paseo.agents.subscribe((update) => {
      if (update.kind === "remove") this.removeAgent(update.agentId);
      else this.ingest(update.agent);
    });
    void (async () => {
      try {
        const result = await paseo.agents.list({
          subscribe: {},
          filter: { includeArchived: true, includeInternal: true, includeBackground: true },
        });
        this.seed(result.entries.map((entry) => entry.agent));
        this.stopStream = () => {
          void result.subscription?.release().catch(() => {});
        };
        console.log(`session-tokens: tracking ${this.agents.size} agent(s)`);
      } catch (error) {
        console.error("session-tokens: agent stream failed", error);
      }
    })();
  }

  /** First snapshot of an agent; seeds its history without counting a turn. */
  seed(agents: readonly AgentSnapshotInput[]): void {
    for (const agent of agents) {
      if (this.agents.has(agent.id)) continue;
      this.ingest(agent);
    }
  }

  ingest(agent: AgentSnapshotInput): void {
    const firstSeen = !this.agents.has(agent.id);
    const entry = firstSeen ? this.createEntry(agent) : this.agents.get(agent.id)!;

    entry.workspaceId = agent.workspaceId ?? entry.workspaceId;
    entry.parentAgentId = readParentAgentId(agent.labels) ?? entry.parentAgentId;
    entry.provider = agent.provider;
    entry.model = agent.model ?? entry.model;
    entry.title = agent.title ?? entry.title;
    entry.status = agent.status;
    entry.updatedAt = agent.updatedAt;
    entry.archivedAt = agent.archivedAt ?? entry.archivedAt;
    entry.internal = agent.internal === true;
    entry.background = agent.background === true;
    if (agent.lastUsage !== undefined) entry.usage = agent.lastUsage;

    const turnId = agent.activeTurn?.turnId ?? null;
    if (firstSeen) {
      if (turnId === null) {
        // An idle agent's snapshot already carries this session's full history.
        entry.totals = totalsOf(entry.usage) ?? { ...ZERO };
        entry.turnStart = null;
      } else {
        // First seen mid-turn. A snapshot that outgrows the context window is a
        // cumulative counter, so it can seed the history directly; anything
        // else belongs to the running turn and is counted from zero, so no
        // turn is ever counted twice.
        const seeded = totalsOf(entry.usage);
        const cumulative = seeded !== null && this.isCumulativeSnapshot(entry.usage, seeded);
        entry.totals = cumulative && seeded ? { ...seeded } : { ...ZERO };
        entry.turnStart = seeded ?? { ...ZERO };
      }
      entry.activeTurnId = turnId;
    } else if (entry.activeTurnId !== turnId) {
      if (entry.activeTurnId !== null) this.finalizeTurn(entry);
      entry.activeTurnId = turnId;
      entry.turnStart = turnId === null ? null : totalsOf(entry.usage) ?? { ...ZERO };
    }

    if (firstSeen) this.agents.set(agent.id, entry);
    this.notify();
  }

  removeAgent(agentId: string): void {
    if (this.agents.delete(agentId)) this.notify();
  }

  /** Streams the agent's session usage; the initial event pushes at once. */
  watch(agentId: string, listener: (event: SessionUsageEvent) => void): () => void {
    let set = this.listeners.get(agentId);
    if (!set) {
      set = new Set();
      this.listeners.set(agentId, set);
    }
    set.add(listener);
    listener(this.snapshotForAgent(agentId));

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.listeners.get(agentId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(agentId);
        this.lastPushed.delete(agentId);
      }
    };
  }

  snapshotForAgent(agentId: string): SessionUsageEvent {
    const visible = [...this.agents.values()].filter((entry) => !entry.internal);
    const session = visible.find((entry) => entry.id === agentId) ?? null;
    if (!session) {
      return { at: new Date().toISOString(), session: null, agents: [] };
    }
    const tree = this.collectTree(session, visible);
    const agents = tree.map((entry) => this.toAgentUsage(entry, entry.id !== session.id));
    const totals = agents.reduce<Totals>(
      (sum, agent) => ({
        input: sum.input + agent.inputTokens,
        cached: sum.cached + agent.cachedInputTokens,
        output: sum.output + agent.outputTokens,
        cost: sum.cost + agent.costUsd,
      }),
      { ...ZERO },
    );
    return {
      at: new Date().toISOString(),
      session: {
        agentId: session.id,
        title: session.title,
        provider: session.provider,
        model: session.model,
        status: session.status,
        running: session.activeTurnId !== null,
        turns: session.turns,
        inputTokens: totals.input,
        cachedInputTokens: totals.cached,
        outputTokens: totals.output,
        costUsd: totals.cost,
        cacheHitRatio: hitRatio(totals),
      },
      agents,
    };
  }

  dispose(): void {
    this.stopListener?.();
    this.stopStream?.();
    this.stopListener = null;
    this.stopStream = null;
    this.started = false;
    this.listeners.clear();
    this.lastPushed.clear();
    this.agents.clear();
  }

  private createEntry(agent: AgentSnapshotInput): AgentEntry {
    return {
      id: agent.id,
      workspaceId: agent.workspaceId ?? null,
      parentAgentId: readParentAgentId(agent.labels),
      provider: agent.provider,
      model: agent.model ?? null,
      title: agent.title ?? null,
      status: agent.status,
      updatedAt: agent.updatedAt,
      archivedAt: agent.archivedAt ?? null,
      internal: agent.internal === true,
      background: agent.background === true,
      usage: null,
      totals: { ...ZERO },
      turns: 0,
      activeTurnId: null,
      turnStart: null,
    };
  }

  /** Adds one finished turn's usage to the agent's session totals. */
  private finalizeTurn(entry: AgentEntry): void {
    const start = entry.turnStart;
    entry.turnStart = null;
    entry.turns += 1;

    const end = totalsOf(entry.usage);
    if (!end) return;
    if (totalTokens(end) <= 0) return;
    if (!start) {
      this.addTotals(entry, end);
      return;
    }
    const endTotal = totalTokens(end);
    const startTotal = totalTokens(start);
    if (endTotal === startTotal) return; // The turn reported no usage.
    if (endTotal < startTotal || this.isPerTurnReport(entry, end)) {
      this.addTotals(entry, end); // Counter reset, or a per-turn report.
      return;
    }
    this.addTotals(entry, {
      input: Math.max(0, end.input - start.input),
      cached: Math.max(0, end.cached - start.cached),
      output: Math.max(0, end.output - start.output),
      cost: Math.max(0, end.cost - start.cost),
    });
  }

  /**
   * True when the reported usage is one turn's worth, i.e. it matches the
   * context window occupancy. Cumulative session totals outgrow the context
   * window after the first turn, so they read as cumulative.
   */
  private isPerTurnReport(entry: AgentEntry, end: Totals): boolean {
    const contextUsed = entry.usage?.contextWindowUsedTokens;
    if (typeof contextUsed !== "number" || !(contextUsed > 0)) return false;
    return totalTokens(end) <= contextUsed * 1.2;
  }

  /** Same test as `isPerTurnReport`, from the snapshot's own totals. */
  private isCumulativeSnapshot(
    usage: AgentSnapshotInput["lastUsage"],
    totals: Totals,
  ): boolean {
    const contextUsed = usage?.contextWindowUsedTokens;
    if (typeof contextUsed !== "number" || !(contextUsed > 0)) return true;
    return totalTokens(totals) > contextUsed * 1.2;
  }

  private addTotals(entry: AgentEntry, add: Totals): void {
    entry.totals.input += add.input;
    entry.totals.cached += add.cached;
    entry.totals.output += add.output;
    entry.totals.cost += add.cost;
  }

  /** The agent plus every subagent below it, archived ones included. */
  private collectTree(root: AgentEntry, all: readonly AgentEntry[]): AgentEntry[] {
    const childrenByParent = new Map<string, AgentEntry[]>();
    for (const entry of all) {
      if (entry.internal || entry.id === root.id || !entry.parentAgentId) continue;
      const siblings = childrenByParent.get(entry.parentAgentId);
      if (siblings) siblings.push(entry);
      else childrenByParent.set(entry.parentAgentId, [entry]);
    }
    const out: AgentEntry[] = [root];
    const queue: AgentEntry[] = [root];
    const seen = new Set<string>([root.id]);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const child of childrenByParent.get(current.id) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        out.push(child);
        queue.push(child);
      }
    }
    return out;
  }

  private toAgentUsage(entry: AgentEntry, isSubagent: boolean): SessionUsageEvent["agents"][number] {
    const totals = this.liveTotals(entry);
    return {
      agentId: entry.id,
      title: entry.title,
      provider: entry.provider,
      model: entry.model,
      status: entry.status,
      isSubagent,
      turns: entry.turns,
      inputTokens: totals.input,
      cachedInputTokens: totals.cached,
      outputTokens: totals.output,
      costUsd: totals.cost,
    };
  }

  /**
   * Session totals right now: the accumulated turns plus, while a turn runs on
   * a cumulative reporter, the tokens that turn has used so far. Per-turn
   * reporters only know the finished turns, so they keep the accumulated sum.
   */
  private liveTotals(entry: AgentEntry): Totals {
    const base = entry.totals;
    if (entry.activeTurnId === null || entry.turnStart === null) return base;
    const live = totalsOf(entry.usage);
    if (!live || !this.isCumulativeSnapshot(entry.usage, live)) return base;
    return {
      input: base.input + Math.max(0, live.input - entry.turnStart.input),
      cached: base.cached + Math.max(0, live.cached - entry.turnStart.cached),
      output: base.output + Math.max(0, live.output - entry.turnStart.output),
      cost: base.cost + Math.max(0, live.cost - entry.turnStart.cost),
    };
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    for (const agentId of [...this.listeners.keys()]) {
      const set = this.listeners.get(agentId);
      if (!set || set.size === 0) continue;
      const event = this.snapshotForAgent(agentId);
      const { at: _at, ...rest } = event;
      const signature = JSON.stringify(rest);
      if (this.lastPushed.get(agentId) === signature) continue;
      this.lastPushed.set(agentId, signature);
      for (const listener of set) listener(event);
    }
  }
}

function hitRatio(totals: Totals): number | null {
  const denominator = totals.input + totals.cached;
  if (denominator <= 0) return null;
  return totals.cached / denominator;
}
