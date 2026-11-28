import { defineSubscription, type SubscriptionEvent } from "@getpaseo/plugin";
import { z } from "zod";

const tokenTotals = z.object({
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number(),
});

const agentUsage = tokenTotals.extend({
  agentId: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  status: z.string(),
  isSubagent: z.boolean(),
  turns: z.number(),
});

const sessionSummary = tokenTotals.extend({
  agentId: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  status: z.string(),
  running: z.boolean(),
  turns: z.number(),
  cacheHitRatio: z.number().nullable(),
});

/**
 * Live token usage for one agent: the agent itself plus every subagent below
 * it. The daemon reports usage per agent, not per session, and providers
 * disagree on what a usage snapshot means, so the server accumulates the agent
 * tree and streams the result to the composer badge.
 */
export const sessionUsageSubscription = defineSubscription({
  name: "session-usage.watch",
  input: z.object({
    agentId: z.string(),
  }),
  event: z.object({
    at: z.string(),
    session: sessionSummary.nullable(),
    agents: z.array(agentUsage),
  }),
});

export type SessionUsageEvent = SubscriptionEvent<typeof sessionUsageSubscription>;
