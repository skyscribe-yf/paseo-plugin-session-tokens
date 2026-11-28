import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SessionTokensBadge } from "./client/badge";

/**
 * A circular cache-hit badge in the composer's control row, under the prompt
 * input of every agent. Paseo places composer controls inline when the composer
 * has room and folds them into the overflow sheet when it does not.
 */
export default function contribute(client: PluginClientContext) {
  const remove = client.addComposerItem({
    id: "session-tokens",
    Component: SessionTokensBadge,
  });
  return remove;
}
