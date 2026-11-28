# Session Tokens

Puts the current session's token usage in the composer: a circle in the prompt
input's control row shows the session's cumulative cache hit rate — a solid arc
sweeping clockwise from 12 o'clock for the hit rate over a dashed remainder,
coloured green at 90%+ down to red under 50% — and tapping it opens the token
breakdown — input, cached and output tokens, cost, turn count, and every
subagent's usage.

## How it works

The daemon reports usage per agent, not per session, and providers disagree on
what a usage snapshot means. The plugin's daemon-side tracker therefore follows
the agent stream and accumulates each agent's turns:

- **Cumulative reporters** (pi, Claude, OpenCode, ACP agents such as Command
  Code) report session totals, so a turn adds the delta of the snapshot.
- **Per-turn reporters** (Codex and most ACP agents) report the last turn only,
  so a turn adds the whole snapshot. These are recognised because a turn's
  tokens match the context window occupancy, which cumulative totals outgrow
  after the first turn.

While a turn runs, a cumulative reporter's snapshot keeps growing, so the
streamed totals include the running turn's tokens; per-turn reporters only know
finished turns.

A session is the agent the composer belongs to plus every subagent below it,
found through the `paseo.parent-agent-id` label, and their totals roll up
automatically. Archived subagents stay in the roll-up; Paseo's own internal
helper agents are ignored.

The composer API does not name the agent a control sits in, so the badge writes
a per-mount nonce into the agent's metadata (`session-tokens.composer`) and
reads it back through the agent list to learn which agent it belongs to. The
nonce is removed when the composer goes away. Only the composer on screen
resolves, so exactly one session is watched at a time.

The badge streams the tracker's output, so the number updates live while a turn
runs. Tap opens the details modal; the composer control API has no hover
trigger. Paseo places composer controls inline when the composer has room and
folds them into the overflow sheet when it does not, so on phones the badge
lives in that sheet.

## Setup

Install the plugin for the daemon and enable it. Nothing to configure; no
accounts, tokens, or network access are needed. Works with Paseo 0.18.1 and
later on every platform the app runs on.

## Data and limits

- Reads agent snapshots and the agent stream from the daemon. Nothing leaves the
  machine. The badge writes one short-lived metadata nonce per composer.
- Turn counts start at zero when the plugin loads; token totals include a
  session's earlier history whenever the provider reports cumulative usage.
- Cache writes are not visible in the daemon's usage payload, so the hit rate is
  `cached / (input + cached)`.
- Agents that never report usage (some providers omit it) show a dash.
- The badge identifies its agent through a metadata handshake; two clients
  showing the same agent at once can resolve to the same one.
