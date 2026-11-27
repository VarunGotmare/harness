import { CommandId } from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { importedTitleRepair } from "../project/AgentSessionScanner.ts";
import { forkParked } from "../serverActivation.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/**
 * Imports titled a thread after the raw markup of its first prompt, such as a project
 * thread's `<wake>` envelope, before titles looked inside it. Renames those once on start.
 */
const repair = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const snapshot = yield* projections.getShellSnapshot();
  for (const thread of [...snapshot.threads, ...snapshot.archivedThreads]) {
    if (thread.historyOrigin !== "v1_import") continue;
    if (!/^\s*(?:<[A-Za-z]|@")/.test(thread.title)) continue;
    const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"]);
    const firstPrompt = messages.find((message) => message.role === "user")?.text;
    const title =
      firstPrompt === undefined ? undefined : importedTitleRepair(thread.title, firstPrompt);
    if (title === undefined) continue;
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(yield* randomUuidV4),
      threadId: thread.id,
      title,
    });
  }
});

export const layer = Layer.effectDiscard(
  forkParked(
    repair.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to rename imported threads", { cause }),
      ),
    ),
  ),
);
