import {
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import type { EnvironmentId, ProjectIconOverride, ProjectId } from "@t3tools/contracts";

import { cn, newProjectId } from "../../lib/utils";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  useProjects,
  useServerConfigs,
  useVisibleThreadShells,
  waitForProject,
} from "../../state/entities";
import { useWorkEnvironmentId } from "../../state/workEnvironment";
import { projectEnvironment } from "../../state/projects";
import { threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { readLocalApi } from "../../localApi";
import { toastManager } from "../ui/toast";
import { useNavigate } from "@tanstack/react-router";
import { openProjectChat } from "./useAgentWorkspace";
import type { SpaceEntry } from "./spaces";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  listSpaceEntries,
  spaceFolderPath,
  spaceProjectKeys,
  spaceThreadState,
  type Space,
  type SpaceThreadState,
} from "./spaces";

/** The thread on screen, if the route shows one. */
export function useRouteThread() {
  const params = useParams({ strict: false }) as {
    readonly environmentId?: string;
    readonly threadId?: string;
  };
  return params.environmentId && params.threadId
    ? { environmentId: params.environmentId, threadId: params.threadId }
    : null;
}

/** The Space a thread belongs to: as its orchestrator, or as one of its threads. */
export function spaceOfThread(
  spaces: ReadonlyArray<Space>,
  ref: { readonly environmentId: string; readonly threadId: string } | null,
) {
  if (ref === null) return undefined;
  return spaces.find(
    (space) =>
      space.orchestrator.environmentId === ref.environmentId &&
      (space.orchestrator.id === ref.threadId ||
        space.threads.some((thread) => thread.id === ref.threadId)),
  );
}

const DOT_TONE: Record<SpaceThreadState, string> = {
  "needs-you": "bg-warning",
  // The ring has a gap (transparent top border) so it reads as a spinner; it must also spin.
  working:
    "border-2 border-info border-t-transparent bg-transparent motion-safe:visible-animate-spin",
  idle: "border border-muted-foreground/60 bg-transparent",
  done: "bg-success",
};

export function SpaceStateDot({
  state,
  className,
}: {
  readonly state: SpaceThreadState;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      // Only the working ring animates; the observer runs it while it is on screen.
      ref={state === "working" ? observeVisibleAnimation : undefined}
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT_TONE[state], className)}
    />
  );
}

/** One line on what a thread is doing, under its title. */
export function useSpaceThreadStatus() {
  const gt = useGT();
  return (thread: EnvironmentThreadShell) => {
    if (thread.hasPendingApprovals) return gt("Waiting for your approval");
    if (thread.hasPendingUserInput) return gt("Asked you a question");
    if (thread.runtime?.status === "queued") return gt("Queued");
    if (thread.runtime?.lastError) return gt("Stopped with an error");
    const pr = thread.pullRequests.at(-1);
    if (pr) return gt("PR #{number} linked", { number: pr.number });
    const state = spaceThreadState(thread);
    if (state === "working") return gt("Working…");
    if (state === "done") return gt("Marked done");
    return gt("Ready for your next message");
  };
}

/**
 * The shell leaves out settled delegated threads, so a Space keeps its orchestrator's thread
 * family loaded while it is listed; otherwise finished threads would drop off its board.
 */
export function useSpaceFamilies(spaces: ReadonlyArray<Space>) {
  const keys = spaces
    .map((space) =>
      scopedThreadKey(scopeThreadRef(space.orchestrator.environmentId, space.orchestrator.id)),
    )
    .toSorted()
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds each Space's thread family in the family registry while the sidebar lists it
  useEffect(() => {
    if (keys === "") return;
    const releases = keys.split("\n").flatMap((key) => {
      const ref = parseScopedThreadKey(key);
      return ref === null
        ? []
        : [threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId)];
    });
    return () => {
      for (const release of releases) release();
    };
  }, [keys]);
}

/** Keys of the projects made as Spaces; every thread in one belongs to its Space. */
export function useSpaceProjectKeys() {
  const projects = useProjects();
  const configs = useServerConfigs();
  return spaceProjectKeys(
    projects,
    (environmentId) => configs.get(environmentId as EnvironmentId)?.newProjectsRoot,
  );
}

/** Every Space with its project, orchestrator and threads, most recently active first. */
export function useSpaceEntries() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const configs = useServerConfigs();
  return listSpaceEntries(
    projects.filter((project) => !project.isScratch),
    threads,
    (environmentId) => configs.get(environmentId as EnvironmentId)?.newProjectsRoot,
  );
}

export type SpaceDraft = {
  readonly name: string;
  readonly icon: ProjectIconOverride | null;
  readonly folders: ReadonlyArray<{ readonly path: string; readonly name: string }>;
};

/** Makes a Space in its own folder, so the user only ever names it. */
export function useCreateSpace() {
  const projects = useProjects();
  const configs = useServerConfigs();
  const primary = useWorkEnvironmentId();
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const update = useOrchestrationCommand(projectEnvironment.update, { reportFailure: false });
  const environmentId =
    (primary !== null && configs.get(primary)?.newProjectsRoot ? primary : null) ??
    [...configs].find(([, config]) => config.newProjectsRoot)?.[0] ??
    null;
  const root =
    environmentId === null ? null : (configs.get(environmentId)?.newProjectsRoot ?? null);
  const ready = environmentId !== null && root !== null;
  const createSpace = async (
    draft: SpaceDraft,
  ): Promise<{ environmentId: EnvironmentId; projectId: ProjectId } | null> => {
    if (environmentId === null || root === null) return null;
    const projectId = newProjectId();
    const taken = new Set(projects.map((project) => project.workspaceRoot));
    const result = await create({
      environmentId,
      input: {
        projectId,
        title: draft.name.trim(),
        workspaceRoot: spaceFolderPath(root, draft.name, taken),
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
        ...(draft.folders.length > 0 ? { trackedFolders: draft.folders } : {}),
      },
    });
    if (result._tag !== "Success") return null;
    await waitForProject(scopeProjectRef(environmentId, projectId)).catch(() => null);
    if (draft.icon !== null) {
      await update({
        environmentId,
        input: { projectId, faviconPath: null, projectIcon: draft.icon },
      });
    }
    return { environmentId, projectId };
  };
  return { ready, createSpace };
}

/** Open, pin, archive and delete, the same from the Spaces page, the sidebar and a Space's header. */
export function useSpaceActions() {
  const gt = useGT();
  const navigate = useNavigate();
  const update = useOrchestrationCommand(projectEnvironment.update, { reportFailure: false });
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const archiveThread = useOrchestrationCommand(threadEnvironment.archive, {
    reportFailure: false,
  });
  const deleteThread = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const fail = (title: string) => toastManager.add({ type: "error", title });
  const projectUpdate = async (
    space: SpaceEntry,
    input: { pinned?: boolean; archived?: boolean; title?: string },
    failure: string,
  ) => {
    const result = await update({
      environmentId: space.project.environmentId as EnvironmentId,
      input: { projectId: space.project.id as ProjectId, ...input },
    });
    if (result._tag !== "Success") fail(failure);
    return result._tag === "Success";
  };
  return {
    open: (space: {
      readonly project: { readonly environmentId: string; readonly id: string };
      readonly orchestrator: SpaceEntry["orchestrator"];
    }) => {
      if (space.orchestrator) {
        openProjectChat(
          navigate,
          scopeThreadRef(space.orchestrator.environmentId, space.orchestrator.id),
        );
        return;
      }
      void navigate({
        to: "/workspace/$projectEnvironmentId/$projectId",
        params: {
          projectEnvironmentId: space.project.environmentId,
          projectId: space.project.id,
        },
      });
    },
    setPinned: (space: SpaceEntry, pinned: boolean) =>
      projectUpdate(
        space,
        { pinned },
        pinned ? gt("Could not pin the space") : gt("Could not unpin the space"),
      ),
    rename: (space: SpaceEntry, title: string) =>
      projectUpdate(space, { title }, gt("Could not rename the space")),
    setArchived: async (space: SpaceEntry, archived: boolean) => {
      if (space.ownFolder) {
        return projectUpdate(
          space,
          { archived, ...(archived ? { pinned: false } : {}) },
          archived ? gt("Could not archive the space") : gt("Could not restore the space"),
        );
      }
      // An older Space shares a folder project with your chats, so only its orchestrator goes.
      if (!space.orchestrator) return false;
      const result = await archiveThread({
        environmentId: space.orchestrator.environmentId,
        input: { threadId: space.orchestrator.id },
      });
      if (result._tag !== "Success") fail(gt("Could not archive the space"));
      return result._tag === "Success";
    },
    remove: async (space: SpaceEntry) => {
      const api = readLocalApi();
      const confirmed = await api?.dialogs.confirm(
        space.ownFolder
          ? gt(
              'Delete "{name}"? Its chat, threads, instructions and memory are removed. Folders and repos you added stay on disk.',
              { name: space.project.title },
            )
          : gt(
              'Delete "{name}"? Its orchestrator chat is removed. The folder and your other chats in it stay.',
              { name: space.project.title },
            ),
        { variant: "destructive" },
      );
      if (!confirmed) return false;
      if (space.ownFolder) {
        const result = await deleteProject({
          environmentId: space.project.environmentId as EnvironmentId,
          input: { projectId: space.project.id as ProjectId, force: true },
        });
        if (result._tag !== "Success") fail(gt("Could not delete the space"));
        return result._tag === "Success";
      }
      if (!space.orchestrator) return false;
      const result = await deleteThread({
        environmentId: space.orchestrator.environmentId,
        input: { threadId: space.orchestrator.id },
      });
      if (result._tag !== "Success") fail(gt("Could not delete the space"));
      return result._tag === "Success";
    },
  };
}
