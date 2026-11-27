import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** The primary environment's scheduled tasks, which VZN shows as routines, and what can be done to one. */
export function useRoutines() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { label: "routine save" });
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "routine enabled",
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { label: "routine run" });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "routine delete",
  });

  const report = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title,
        description: String(squashAtomCommandFailure(result)),
      });
    }
    return false;
  };

  return {
    environmentId,
    routines: (query.data?.tasks ?? []) as ReadonlyArray<ScheduledTask>,
    timeZone: query.data?.timeZone,
    loading: query.data === null && query.error === null && environmentId !== null,
    error: query.error,
    save: async (input: ScheduledTaskUpsertInput) =>
      environmentId !== null &&
      report(gt("Could not save the routine"), await upsert({ environmentId, input })),
    setEnabled: async (task: ScheduledTask, enabled: boolean) =>
      environmentId !== null &&
      report(
        gt("Could not update the routine"),
        await toggle({ environmentId, input: { id: task.id, enabled } }),
      ),
    runNow: async (task: ScheduledTask) =>
      environmentId !== null &&
      report(
        gt("Could not start the routine"),
        await runNow({ environmentId, input: { id: task.id } }),
      ),
    remove: async (task: ScheduledTask) =>
      environmentId !== null &&
      report(
        gt("Could not delete the routine"),
        await remove({ environmentId, input: { id: task.id } }),
      ),
  };
}
