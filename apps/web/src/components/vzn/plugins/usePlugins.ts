import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, VznPluginsAction, VznPluginsListResult } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { useContext, useEffect } from "react";

import {
  vznMcpStatus,
  vznPluginOptions,
  vznPluginsFingerprint,
  vznPluginsList,
  vznPluginsRun,
} from "../../../state/claudeAgents";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useAtomCommand } from "../../../state/use-atom-command";

const idle = Atom.make(AsyncResult.initial(true));
const listAtom = (environmentId: EnvironmentId | null) =>
  environmentId === null ? idle : vznPluginsList({ environmentId, input: {} });
const fingerprintAtom = (environmentId: EnvironmentId | null) =>
  environmentId === null ? idle : vznPluginsFingerprint({ environmentId, input: {} });
const statusAtom = (environmentId: EnvironmentId | null) =>
  environmentId === null ? idle : vznMcpStatus({ environmentId, input: {} });

const errorMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ||
    (typeof error === "object" && error !== null && "message" in error)
    ? String((error as { message: unknown }).message)
    : String(error);
};

/**
 * What Claude has installed on the host. Claude Code and the Claude app change the same files, so
 * the page checks their times every few seconds and re-reads the list when one moves.
 */
export function usePlugins() {
  const environmentId = usePrimaryEnvironmentId();
  const registry = useContext(RegistryContext);
  const list = listAtom(environmentId);
  const listResult = useAtomValue(list);
  const data: VznPluginsListResult | null = AsyncResult.getOrElse(listResult, () => null);
  const fingerprint = fingerprintAtom(environmentId);
  const fingerprintResult = useAtomValue(fingerprint);
  const latest = AsyncResult.getOrElse(fingerprintResult, () => null);
  const status = statusAtom(environmentId);
  const statusResult = useAtomValue(status);
  const run = useAtomCommand(vznPluginsRun, { reportFailure: false });
  const readOptions = useAtomCommand(vznPluginOptions, { reportFailure: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Claude Code and the Claude app write these files outside VZN, so their times are polled
  useEffect(() => {
    const check = () => registry.refresh(fingerprint);
    const timer = window.setInterval(check, 4_000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [registry, fingerprint]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a changed file time means another app changed the setup, so the list is read again
  useEffect(() => {
    if (data && latest && latest.fingerprint !== data.fingerprint) registry.refresh(list);
  }, [registry, list, data, latest]);

  return {
    data,
    loading: data === null && listResult._tag !== "Failure",
    error: listResult._tag === "Failure" ? errorMessage(listResult.cause) : null,
    refreshing: listResult.waiting,
    refresh: () => registry.refresh(list),
    status: AsyncResult.getOrElse(statusResult, () => null),
    statusLoading: statusResult.waiting || statusResult._tag === "Initial",
    checkStatus: () => registry.refresh(status),
    /** Runs a change; resolves to the CLI's message, or throws its error. */
    act: async (action: VznPluginsAction) => {
      if (environmentId === null) throw new Error("No environment is connected.");
      const result = await run({ environmentId, input: { action } });
      registry.refresh(list);
      if (result._tag === "Failure") throw new Error(errorMessage(result.cause));
      return result.value.message;
    },
    options: async (pluginId: string) => {
      if (environmentId === null) throw new Error("No environment is connected.");
      const result = await readOptions({ environmentId, input: { pluginId } });
      if (result._tag === "Failure") throw new Error(errorMessage(result.cause));
      return result.value;
    },
  };
}
