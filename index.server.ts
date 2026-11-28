import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sessionUsageSubscription } from "./shared/usage";
import { UsageTracker } from "./server/tracker";

export default function contribute(server: PluginServerContext) {
  const tracker = new UsageTracker();

  server.handle(sessionUsageSubscription, ({ agentId }, { paseo, push, signal }) => {
    // The daemon exposes its API through handlers, so the agent stream starts
    // with the first watcher and stops when the plugin stops.
    tracker.start(paseo);
    const release = tracker.watch(agentId, (event) => {
      void push(event).catch(() => {});
    });
    signal.addEventListener("abort", release, { once: true });
  });

  return () => tracker.dispose();
}
