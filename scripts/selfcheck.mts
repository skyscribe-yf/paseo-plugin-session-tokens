/**
 * Self-check for the accumulation logic. Run with:
 *   node scripts/selfcheck.mts
 * (Node strips the TypeScript types; no build step or extra dependency.)
 */
import { UsageTracker, type AgentSnapshotInput } from "../server/tracker.ts";

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`ok   ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function snapshot(overrides: Partial<AgentSnapshotInput> & { id: string }): AgentSnapshotInput {
  return {
    provider: "pi",
    workspaceId: "wks-1",
    status: "idle",
    updatedAt: "2026-11-28T10:00:00.000Z",
    title: "Session",
    model: "stepfun/step-5-preview",
    labels: {},
    ...overrides,
  };
}

function usage(input: number, cached: number, output: number, contextUsed = 0, cost = 0) {
  return {
    inputTokens: input,
    cachedInputTokens: cached,
    outputTokens: output,
    totalCostUsd: cost,
    ...(contextUsed > 0 ? { contextWindowUsedTokens: contextUsed } : {}),
  };
}

// --- Cumulative reporters (pi / Claude / OpenCode / Command Code) ------------

const cumulative = new UsageTracker();
cumulative.ingest(snapshot({ id: "root", lastUsage: usage(48_000, 3_400_000, 9_500, 150_000, 0.107) }));
cumulative.ingest(
  snapshot({ id: "root", status: "running", activeTurn: { turnId: "t1" }, lastUsage: usage(48_000, 3_400_000, 9_500, 150_000, 0.107) }),
);
cumulative.ingest(
  snapshot({ id: "root", status: "running", activeTurn: { turnId: "t1" }, lastUsage: usage(49_500, 3_480_000, 9_800, 152_000, 0.109) }),
);
cumulative.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(50_331, 3_564_288, 10_066, 153_000, 0.1116) }));

const cumulativeEvent = cumulative.snapshotForAgent("root");
check(
  "cumulative: totals match the final snapshot",
  cumulativeEvent.session?.inputTokens === 50_331 &&
    cumulativeEvent.session?.cachedInputTokens === 3_564_288 &&
    cumulativeEvent.session?.outputTokens === 10_066,
  JSON.stringify(cumulativeEvent.session),
);
check("cumulative: one turn counted", cumulativeEvent.session?.turns === 1);
check(
  "cumulative: hit ratio is cached / (input + cached)",
  cumulativeEvent.session?.cacheHitRatio === 3_564_288 / (50_331 + 3_564_288),
);

// A second turn only adds its own delta.
cumulative.ingest(snapshot({ id: "root", status: "running", activeTurn: { turnId: "t2" } }));
cumulative.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(51_500, 3_700_000, 10_500, 154_000, 0.115) }));
const afterTwoTurns = cumulative.snapshotForAgent("root");
check(
  "cumulative: second turn adds only the delta",
  afterTwoTurns.session?.inputTokens === 51_500 && afterTwoTurns.session?.turns === 2,
  JSON.stringify(afterTwoTurns.session),
);

// A counter reset (new provider session on the same agent) adds the new value.
cumulative.ingest(snapshot({ id: "root", status: "running", activeTurn: { turnId: "t3" } }));
cumulative.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(500, 4_000, 100, 5_000, 0.001) }));
const afterReset = cumulative.snapshotForAgent("root");
check(
  "cumulative: counter reset adds the fresh total",
  afterReset.session?.inputTokens === 52_000 && afterReset.session?.turns === 3,
  JSON.stringify(afterReset.session),
);

// --- Per-turn reporters (Codex and most ACP agents) --------------------------

const perTurn = new UsageTracker();
perTurn.ingest(snapshot({ id: "codex", provider: "codex", lastUsage: usage(5_000, 190_000, 1_000, 196_000) }));
perTurn.ingest(snapshot({ id: "codex", provider: "codex", status: "running", activeTurn: { turnId: "c1" } }));
perTurn.ingest(snapshot({ id: "codex", provider: "codex", status: "idle", lastUsage: usage(6_000, 240_000, 1_200, 247_200) }));
perTurn.ingest(snapshot({ id: "codex", provider: "codex", status: "running", activeTurn: { turnId: "c2" } }));
perTurn.ingest(snapshot({ id: "codex", provider: "codex", status: "idle", lastUsage: usage(3_000, 120_000, 800, 123_800) }));

const perTurnEvent = perTurn.snapshotForAgent("codex");
check(
  "per-turn: every turn's full usage is added",
  perTurnEvent.session?.inputTokens === 14_000 &&
    perTurnEvent.session?.cachedInputTokens === 550_000 &&
    perTurnEvent.session?.outputTokens === 3_000 &&
    perTurnEvent.session?.turns === 2,
  JSON.stringify(perTurnEvent.session),
);

// --- Turns that report nothing ----------------------------------------------

const noop = new UsageTracker();
noop.ingest(snapshot({ id: "quiet", lastUsage: usage(1_000, 2_000, 500) }));
noop.ingest(snapshot({ id: "quiet", status: "running", activeTurn: { turnId: "q1" } }));
noop.ingest(snapshot({ id: "quiet", status: "idle", lastUsage: usage(1_000, 2_000, 500) }));
const noopEvent = noop.snapshotForAgent("quiet");
check(
  "no-op turn adds nothing but still counts",
  noopEvent.session?.inputTokens === 1_000 && noopEvent.session?.turns === 1,
  JSON.stringify(noopEvent.session),
);

// --- First sight mid-turn ----------------------------------------------------

// A young session's snapshot belongs to the running turn, so counting starts
// at zero and the finished turn's total is what shows up.
const midTurn = new UsageTracker();
midTurn.ingest(snapshot({ id: "late", status: "running", activeTurn: { turnId: "l1" }, lastUsage: usage(10_000, 90_000, 2_000, 100_000) }));
midTurn.ingest(snapshot({ id: "late", status: "idle", lastUsage: usage(11_000, 100_000, 2_100, 112_000) }));
const midTurnEvent = midTurn.snapshotForAgent("late");
check(
  "mid-turn first sight counts the finished turn",
  midTurnEvent.session?.inputTokens === 11_000 && midTurnEvent.session?.turns === 1,
  JSON.stringify(midTurnEvent.session),
);

// A mature cumulative snapshot outgrows the context window, so it seeds the
// session's history instead of being counted twice.
const midTurnMature = new UsageTracker();
midTurnMature.ingest(
  snapshot({ id: "grown", status: "running", activeTurn: { turnId: "g1" }, lastUsage: usage(48_000, 3_400_000, 9_500, 150_000) }),
);
midTurnMature.ingest(snapshot({ id: "grown", status: "idle", lastUsage: usage(50_331, 3_564_288, 10_066, 153_000) }));
const midTurnMatureEvent = midTurnMature.snapshotForAgent("grown");
check(
  "mid-turn first sight keeps cumulative history",
  midTurnMatureEvent.session?.inputTokens === 50_331 &&
    midTurnMatureEvent.session?.cachedInputTokens === 3_564_288 &&
    midTurnMatureEvent.session?.turns === 1,
  JSON.stringify(midTurnMatureEvent.session),
);

// --- Live totals during a running turn ---------------------------------------

const live = new UsageTracker();
live.ingest(snapshot({ id: "grow", lastUsage: usage(20_000, 1_800_000, 4_000, 120_000) }));
const beforeTurn = live.snapshotForAgent("grow");
check(
  "live: an idle session shows the seeded history",
  beforeTurn.session?.inputTokens === 20_000 && beforeTurn.session?.running === false,
  JSON.stringify(beforeTurn.session),
);
live.ingest(snapshot({ id: "grow", status: "running", activeTurn: { turnId: "g1" } }));
live.ingest(snapshot({ id: "grow", status: "running", activeTurn: { turnId: "g1" }, lastUsage: usage(21_500, 1_950_000, 4_400, 130_000) }));
const midTurnLive = live.snapshotForAgent("grow");
check(
  "live: a running turn adds its in-flight tokens",
  midTurnLive.session?.inputTokens === 21_500 &&
    midTurnLive.session?.cachedInputTokens === 1_950_000 &&
    midTurnLive.session?.running === true &&
    midTurnLive.session?.turns === 0,
  JSON.stringify(midTurnLive.session),
);
live.ingest(snapshot({ id: "grow", status: "idle", lastUsage: usage(21_500, 1_950_000, 4_400, 130_000) }));
const afterTurn = live.snapshotForAgent("grow");
check(
  "live: the finished turn keeps the same total",
  afterTurn.session?.inputTokens === 21_500 && afterTurn.session?.turns === 1,
  JSON.stringify(afterTurn.session),
);

// --- The subagent tree -------------------------------------------------------

const tree = new UsageTracker();
tree.ingest(snapshot({ id: "root", title: "Main session", lastUsage: usage(10_000, 90_000, 2_000, 100_000) }));
tree.ingest(
  snapshot({
    id: "child",
    title: "fix-worker",
    labels: { "paseo.parent-agent-id": "root" },
    updatedAt: "2026-11-28T10:05:00.000Z",
    lastUsage: usage(2_000, 18_000, 500, 20_000),
  }),
);
tree.ingest(
  snapshot({
    id: "archived-child",
    title: "reviewer",
    labels: { "paseo.parent-agent-id": "root" },
    archivedAt: "2026-11-28T10:06:00.000Z",
    updatedAt: "2026-11-28T10:06:00.000Z",
    lastUsage: usage(1_000, 9_000, 250, 10_000),
  }),
);
tree.ingest(snapshot({ id: "other-root", updatedAt: "2026-11-28T09:00:00.000Z", lastUsage: usage(5_000, 40_000, 1_000, 45_000) }));
tree.ingest(snapshot({ id: "internal-helper", internal: true, updatedAt: "2026-11-28T12:00:00.000Z", lastUsage: usage(9_000, 9_000, 9_000) }));

const treeEvent = tree.snapshotForAgent("root");
check("tree: the asked-for agent is the session", treeEvent.session?.agentId === "root", JSON.stringify(treeEvent.session));
check(
  "tree: session totals include subagents",
  treeEvent.session?.inputTokens === 13_000 && treeEvent.session?.cachedInputTokens === 117_000,
  JSON.stringify(treeEvent.session),
);
check("tree: every agent is listed", treeEvent.agents.length === 3, JSON.stringify(treeEvent.agents.map((a) => a.agentId)));
check("tree: subagent rows are flagged", treeEvent.agents.filter((a) => a.isSubagent).length === 2);

// A subagent's own session is rooted at the subagent.
const childEvent = tree.snapshotForAgent("child");
check(
  "tree: a subagent session holds only its own tree",
  childEvent.session?.agentId === "child" && childEvent.agents.length === 1,
  JSON.stringify(childEvent.agents.map((a) => a.agentId)),
);

// Internal helpers and unknown agents have no session.
check("internal agents have no session", tree.snapshotForAgent("internal-helper").session === null);
check("unknown agents have no session", tree.snapshotForAgent("nope").session === null);

// --- Watch notifications -----------------------------------------------------

const watched = new UsageTracker();
const seen: string[] = [];
const release = watched.watch("root", (event) => seen.push(event.session?.agentId ?? "none"));
check("watch: initial event pushes at once", seen.length === 1);
watched.ingest(snapshot({ id: "root", lastUsage: usage(1_000, 2_000, 100) }));
check("watch: a new session pushes", seen.length === 2, `seen=${seen.length}`);
const afterStart = seen.length;
watched.ingest(snapshot({ id: "root", lastUsage: usage(1_000, 2_000, 100) }));
check("watch: an unchanged snapshot does not push", seen.length === afterStart, `seen=${seen.length}`);
watched.ingest(snapshot({ id: "root", status: "running", activeTurn: { turnId: "w1" } }));
watched.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(1_500, 3_000, 200) }));
check("watch: changed totals push", seen.length === afterStart + 2, `seen=${seen.length}`);
const beforeOther = seen.length;
watched.ingest(snapshot({ id: "elsewhere", workspaceId: "wks-2", lastUsage: usage(9_000, 9_000, 900) }));
check("watch: other agents do not push", seen.length === beforeOther, `seen=${seen.length}`);
release();
watched.ingest(snapshot({ id: "root", status: "running", activeTurn: { turnId: "w2" } }));
watched.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(2_000, 4_000, 300) }));
check("watch: released listeners stop", seen.length === beforeOther, `seen=${seen.length}`);

watched.ingest(snapshot({ id: "root", status: "running", activeTurn: { turnId: "w3" } }));
watched.ingest(snapshot({ id: "root", status: "idle", lastUsage: usage(2_500, 5_000, 400) }));
watched.removeAgent("root");
check("removeAgent drops the agent", watched.snapshotForAgent("root").session === null);

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
