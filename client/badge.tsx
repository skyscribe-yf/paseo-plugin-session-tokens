import { type PluginComposerItemProps, useComposer, usePaseo, useSubscription } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SessionTokensDetails } from "./details";
import { formatCompact, formatPercent } from "../shared/format";
import { sessionUsageSubscription, type SessionUsageEvent } from "../shared/usage";

/**
 * Metadata key that stamps the composer this badge sits in. The composer API
 * does not name its agent, so the badge writes a per-mount nonce into the
 * agent's metadata and watches the agent stream until that nonce comes back.
 */
const COMPOSER_MARKER = "session-tokens.composer";

/** Cache hit rate bands, from healthy to starving. */
function badgeTone(ratio: number | null): "success" | "accent" | "warning" | "danger" | "muted" {
  if (ratio === null) return "muted";
  if (ratio >= 0.9) return "success";
  if (ratio >= 0.7) return "accent";
  if (ratio >= 0.5) return "warning";
  return "danger";
}

function badgeLabel(ratio: number | null): string {
  if (ratio === null) return "–";
  return `${Math.round(ratio * 100)}%`;
}

/**
 * Resolves the agent whose composer this badge sits in. Writes a fresh nonce
 * into the agent metadata and reads it back through the agent list; the
 * composer API exposes no agent id, and `agents.subscribe` carries no events
 * unless something opened an agent list subscription. A write that never lands
 * (older host) simply leaves the badge unresolved.
 */
function useComposerAgentId(): string | null {
  const composer = useComposer();
  const paseo = usePaseo();
  const composerRef = useRef(composer);
  composerRef.current = composer;
  const [agentId, setAgentId] = useState<string | null>(null);

  useEffect(() => {
    if (composer.context !== "agent") {
      setAgentId(null);
      return;
    }
    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void composerRef.current.setMetadata({ [COMPOSER_MARKER]: nonce }).catch(() => {});

    const attempt = async (remaining: number) => {
      try {
        const list = await paseo.agents.list();
        const match = list.entries.find((entry) => entry.agent.metadata?.[COMPOSER_MARKER] === nonce);
        if (cancelled) return;
        if (match) {
          setAgentId(match.agent.id);
          return;
        }
      } catch {
        // Retry: the marker write may not have landed yet.
      }
      if (cancelled || remaining <= 0) return;
      timer = setTimeout(() => void attempt(remaining - 1), 150);
    };
    void attempt(12);

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      void composerRef.current.setMetadata({ [COMPOSER_MARKER]: null }).catch(() => {});
    };
  }, [composer.context, paseo]);

  return agentId;
}

interface BadgeBodyProps extends PluginComposerItemProps {
  agentId: string;
  open: boolean;
  onOpenChange(open: boolean): void;
}

function BadgeBody({ agentId, open, onOpenChange, theme, layout }: BadgeBodyProps) {
  const [event, setEvent] = useState<SessionUsageEvent | null>(null);
  useSubscription(sessionUsageSubscription, { agentId }, setEvent);

  const session = event?.session ?? null;
  const ratio = session?.cacheHitRatio ?? null;
  const tone = badgeTone(ratio);
  const color =
    tone === "success"
      ? theme.colors.statusSuccess
      : tone === "warning"
        ? theme.colors.statusWarning
        : tone === "danger"
          ? theme.colors.statusDanger
          : tone === "muted"
            ? theme.colors.foregroundMuted
            : theme.colors.accent;
  const size = layout.compact ? 26 : 30;

  const label = useCallback(() => {
    if (!session) return "Session tokens";
    const total = session.inputTokens + session.cachedInputTokens + session.outputTokens;
    const parts = [`Cache hit ${ratio === null ? "n/a" : formatPercent(ratio)}`, `${formatCompact(total)} tokens`];
    if (session.turns > 0) parts.push(`${session.turns} turns`);
    return `Session tokens · ${parts.join(" · ")}`;
  }, [session, ratio]);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label()}
        onPress={() => onOpenChange(true)}
        style={({ pressed }) => [
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            // The ring carries the same colour as the number, so the band reads
            // at a glance without relying on colour alone.
            borderWidth: 2,
            borderColor: color,
            backgroundColor: theme.colors.surface2,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Text style={{ color, fontSize: size <= 26 ? 9 : 10, fontWeight: "700" }}>{badgeLabel(ratio)}</Text>
      </Pressable>
      <Modal title="Session tokens" open={open} onOpenChange={onOpenChange}>
        <Modal.Content>
          <SessionTokensDetails theme={theme} layout={layout} event={event} />
        </Modal.Content>
      </Modal>
    </View>
  );
}

/**
 * Composer control: a circle with the session's cumulative cache hit rate.
 * Tap opens the token breakdown, subagents included.
 */
export function SessionTokensBadge(props: PluginComposerItemProps) {
  const agentId = useComposerAgentId();
  const [open, setOpen] = useState(false);
  if (agentId === null) return null;
  return <BadgeBody {...props} agentId={agentId} open={open} onOpenChange={setOpen} />;
}
