import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useThreadActions } from "../../hooks/useThreadActions";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { SPACE_DONE_TAG } from "./spaces";

/**
 * Resolving a thread settles it, which moves it to Finished; reopening unsettles it and keeps it
 * open until its next activity. Reopening also clears the done tag older builds used.
 */
export function useResolveThread() {
  const { settleThread, unsettleThread } = useThreadActions();
  const setTag = useOrchestrationCommand(threadEnvironment.setTag, { reportFailure: false });
  return async (thread: EnvironmentThreadShell, resolved: boolean): Promise<boolean> => {
    const target = { environmentId: thread.environmentId, threadId: thread.id };
    if (resolved) return (await settleThread(target))._tag === "Success";
    const result = await unsettleThread(target);
    if ((thread.source.tags ?? []).includes(SPACE_DONE_TAG)) {
      await setTag({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, tag: SPACE_DONE_TAG, tagged: false },
      });
    }
    return result._tag === "Success";
  };
}
