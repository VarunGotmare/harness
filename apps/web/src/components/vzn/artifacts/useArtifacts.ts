import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, VznArtifact, VznReportsListResult } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useContext, useEffect } from "react";

import {
  vznArtifactRead,
  vznArtifactsList,
  vznArtifactsRemove,
  vznArtifactsSave,
  vznReportsList,
} from "../../../state/claudeAgents";
import { useAtomCommand } from "../../../state/use-atom-command";

const PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const none = Atom.make(AsyncResult.initial(true));

export const artifactsListAtom = (environmentId: EnvironmentId, projectId: string | null) =>
  projectId === null || !PROJECT_ID.test(projectId)
    ? none
    : vznArtifactsList({ environmentId, input: { projectId } });

export const artifactReadAtom = (
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  version: number | null,
) =>
  vznArtifactRead({
    environmentId,
    input: { projectId, id, ...(version === null ? {} : { version }) },
  });

/** A project's artifacts, newest first; re-read when the window regains focus. */
export function useProjectArtifacts(environmentId: EnvironmentId, projectId: string | null) {
  const registry = useContext(RegistryContext);
  const atom = artifactsListAtom(environmentId, projectId);
  const result = useAtomValue(atom);
  const list = AsyncResult.getOrElse(result, () => null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- agents write artifacts on the host, so the list is re-read when the window regains focus
  useEffect(() => {
    const reload = () => registry.refresh(atom);
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [registry, atom]);
  const artifacts: ReadonlyArray<VznArtifact> =
    (list as { artifacts?: ReadonlyArray<VznArtifact> } | null)?.artifacts ?? [];
  return {
    artifacts,
    loading: list === null && result._tag !== "Failure",
    refresh: () => registry.refresh(atom),
  };
}

/** Report files in a Space's folder, newest first; re-read when the window regains focus. */
export function useSpaceReports(
  environmentId: EnvironmentId,
  projectId: string | null,
): { readonly reports: VznReportsListResult["reports"]; readonly truncated: boolean } {
  const registry = useContext(RegistryContext);
  const atom =
    projectId === null || !PROJECT_ID.test(projectId)
      ? none
      : vznReportsList({ environmentId, input: { projectId } });
  const list = AsyncResult.getOrElse(useAtomValue(atom), () => null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- agents write reports on the host, so the list is re-read when the window regains focus
  useEffect(() => {
    const reload = () => registry.refresh(atom);
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [registry, atom]);
  const result = list as VznReportsListResult | null;
  return { reports: result?.reports ?? [], truncated: result?.truncated === true };
}

/** Saves, restores, renames and deletes, then re-reads what changed. */
export function useArtifactActions(environmentId: EnvironmentId, projectId: string) {
  const registry = useContext(RegistryContext);
  const save = useAtomCommand(vznArtifactsSave);
  const remove = useAtomCommand(vznArtifactsRemove);
  const refresh = (id: string) => {
    registry.refresh(artifactsListAtom(environmentId, projectId));
    registry.refresh(artifactReadAtom(environmentId, projectId, id, null));
  };
  return {
    refresh,
    save: async (
      id: string,
      input: { content?: string; title?: string; change?: "edit" | "restore" },
    ) => {
      const result = await save({ environmentId, input: { projectId, id, ...input } });
      refresh(id);
      return result._tag === "Success" ? result.value.version : null;
    },
    remove: async (id: string) => {
      const result = await remove({ environmentId, input: { projectId, id } });
      registry.refresh(artifactsListAtom(environmentId, projectId));
      return result._tag === "Success" && result.value.removed;
    },
  };
}
