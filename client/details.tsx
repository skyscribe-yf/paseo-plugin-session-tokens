import { useMemo } from "react";
import { Text, View } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { formatCompact, formatCost, formatInt, formatPercent } from "../shared/format";
import type { SessionUsageEvent } from "../shared/usage";

interface RowProps {
  label: string;
  value: string;
  styles: ReturnType<typeof useStyles>;
}

function Row({ label, value, styles }: RowProps) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

function useStyles(theme: PluginHostProps["theme"], compact: boolean) {
  return useMemo(
    () => ({
      root: { gap: compact ? 6 : 8, minWidth: 260 },
      heading: { color: theme.colors.foreground, fontSize: compact ? 14 : 16, fontWeight: "600" as const },
      sub: { color: theme.colors.foregroundMuted, fontSize: 12 },
      heroRow: {
        flexDirection: "row" as const,
        alignItems: "baseline" as const,
        justifyContent: "space-between" as const,
        gap: 12,
      },
      heroLabel: { color: theme.colors.foregroundMuted, fontSize: 12 },
      heroValue: { color: theme.colors.accent, fontSize: compact ? 20 : 24, fontWeight: "700" as const },
      row: { flexDirection: "row" as const, justifyContent: "space-between" as const, gap: 12 },
      rowLabel: { color: theme.colors.foregroundMuted, fontSize: 12 },
      rowValue: { color: theme.colors.foreground, fontSize: 12 },
      sectionTitle: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const, marginTop: 6 },
      agentRow: { flexDirection: "row" as const, justifyContent: "space-between" as const, gap: 12 },
      agentName: { color: theme.colors.foregroundMuted, fontSize: 12, flexShrink: 1 },
      agentMeta: { color: theme.colors.foreground, fontSize: 12 },
      foot: { color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 6 },
    }),
    [theme, compact],
  );
}

export interface SessionTokensDetailsProps {
  theme: PluginHostProps["theme"];
  layout: { compact: boolean };
  event: SessionUsageEvent | null;
}

/** Token breakdown for the composer badge's modal: session totals and subagents. */
export function SessionTokensDetails({ theme, layout, event }: SessionTokensDetailsProps) {
  const styles = useStyles(theme, layout.compact);
  const session = event?.session ?? null;
  const subagents = (event?.agents ?? []).filter((agent) => agent.isSubagent);

  if (!session) {
    return (
      <View style={styles.root}>
        <Text style={styles.heading}>Session tokens</Text>
        <Text style={styles.sub}>No usage reported for this session yet.</Text>
      </View>
    );
  }

  const total = session.inputTokens + session.cachedInputTokens + session.outputTokens;
  return (
    <View style={styles.root}>
      <Text style={styles.heading}>Session tokens</Text>
      <Text style={styles.sub} numberOfLines={2}>
        {session.title ?? `${session.provider} session`}
        {session.running ? " · running" : ""}
      </Text>
      <View style={styles.heroRow}>
        <Text style={styles.heroLabel}>Cache hit</Text>
        <Text style={styles.heroValue}>
          {session.cacheHitRatio === null ? "–" : formatPercent(session.cacheHitRatio)}
        </Text>
      </View>
      <Row label="Input" value={formatInt(session.inputTokens)} styles={styles} />
      <Row label="Cached" value={formatInt(session.cachedInputTokens)} styles={styles} />
      <Row label="Output" value={formatInt(session.outputTokens)} styles={styles} />
      <Row label="Total" value={formatCompact(total)} styles={styles} />
      <Row label="Cost" value={formatCost(session.costUsd)} styles={styles} />
      <Row label="Turns" value={String(session.turns)} styles={styles} />
      {subagents.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.sectionTitle}>Subagents ({subagents.length})</Text>
          {subagents.map((agent) => (
            <View key={agent.agentId} style={styles.agentRow}>
              <Text style={styles.agentName} numberOfLines={1}>
                {agent.title ?? agent.provider}
              </Text>
              <Text style={styles.agentMeta}>
                {agent.turns} turns ·{" "}
                {formatCompact(agent.inputTokens + agent.cachedInputTokens + agent.outputTokens)} tok
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <Text style={styles.foot}>
        Subagent usage is included. Totals accumulate from the turns observed since this plugin started.
      </Text>
    </View>
  );
}
