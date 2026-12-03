import {
  missingHandoffCards,
  type HandoffCard,
  type HandoffTimelineEntry,
} from "@t3tools/shared/leadHandoffs";

import type { ThreadFeedEntry } from "./threadActivity";

/** By the id of each run's last reply, the handoff card VZN shows because the agent did not. */
export function threadFeedHandoffs(
  feed: ReadonlyArray<ThreadFeedEntry>,
): ReadonlyMap<string, HandoffCard> {
  return missingHandoffCards(
    feed.flatMap((entry): ReadonlyArray<HandoffTimelineEntry> => {
      if (entry.type === "message" && entry.message.role === "assistant") {
        const { runId, id, text } = entry.message;
        return [{ kind: "reply", runId: runId ?? null, messageId: id, text }];
      }
      if (entry.type === "sent-message") {
        return [{ kind: "reply", runId: entry.runId, messageId: null, text: entry.text }];
      }
      if (entry.type !== "activity-group") return [];
      return entry.activities.flatMap(({ projectedItem: { item } }) =>
        item.type === "subagent" && item.origin === "app_owned"
          ? [{ kind: "task" as const, task: item }]
          : [],
      );
    }),
  );
}
