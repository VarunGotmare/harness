import type { SpaceThreadUpdate } from "@t3tools/contracts";

import { entriesFromUpdates } from "./statusList";
import { VznLiveStatusCard } from "./VznLiveStatusCard";

/**
 * A Space orchestrator's update on its threads, as a live status list: each thread stays in the
 * section it was reported in and strikes through once it finishes. Each opens beside the chat.
 */
export function VznSpaceUpdateCard(props: { readonly threads: ReadonlyArray<SpaceThreadUpdate> }) {
  return <VznLiveStatusCard entries={entriesFromUpdates(props.threads)} trusted />;
}
