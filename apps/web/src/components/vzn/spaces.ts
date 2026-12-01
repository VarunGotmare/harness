import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { COORDINATOR_TAG, isCoordinatorThread } from "./agents";
import { threadLane, type ThreadLane } from "./lanes";

/**
 * A Space is a project's orchestrator chat plus every thread it opens. Its threads are not chats:
 * they stay out of the sidebar's chat list and live in the Space's Threads panel. The orchestrator
 * keeps the `vzn:coordinator` tag it had before Spaces had a name, so older ones carry over.
 */
type SpaceThreadFields = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "lineage" | "source" | "archivedAt"
>;

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

/** Keys of every orchestrator chat, for `isSpaceThread`. */
export function spaceOrchestratorKeys(threads: ReadonlyArray<SpaceThreadFields>) {
  return new Set(
    threads
      .filter((thread) => isCoordinatorThread(thread as EnvironmentThreadShell))
      .map(threadKey),
  );
}

/** Key of a project, for the set of projects made as Spaces. */
const spaceProjectKey = (environmentId: string, projectId: string) =>
  `${environmentId}:${projectId}`;

/**
 * True for a Space's orchestrator and every thread it started, however deep. Every thread in a
 * project made as a Space belongs to it too, however it was started.
 */
export function isSpaceThread(
  thread: SpaceThreadFields,
  orchestrators: ReadonlySet<string>,
  spaceProjects: ReadonlySet<string> = new Set(),
) {
  if (spaceProjects.has(spaceProjectKey(thread.environmentId, thread.projectId))) return true;
  // Delegated threads inherit their lead's tags, and the root names the orchestrator.
  if ((thread.source.tags ?? []).includes(COORDINATOR_TAG)) return true;
  return orchestrators.has(`${thread.environmentId}:${thread.lineage.rootThreadId}`);
}

export type SpaceThreadState = "needs-you" | "working" | "review" | "done";

export const SPACE_STATE_ORDER: ReadonlyArray<SpaceThreadState> = [
  "needs-you",
  "working",
  "review",
  "done",
];

/**
 * The tag older builds put on a thread you marked done. Marking done now settles the thread, so
 * the tag is only cleared on reopen.
 */
export const SPACE_DONE_TAG = "vzn:done";

const SPACE_STATE_OF_LANE: Record<ThreadLane, SpaceThreadState> = {
  waiting: "needs-you",
  working: "working",
  review: "review",
  finished: "done",
};

/** Where a thread sits in the Threads panel: the board's lane under the Space's names. */
export function spaceThreadState(thread: EnvironmentThreadShell): SpaceThreadState {
  return SPACE_STATE_OF_LANE[threadLane(thread)];
}

/**
 * The threads of a Space, not counting its orchestrator: the ones the orchestrator opened, or in a
 * project made as a Space, every thread there, including ones started before it had an orchestrator.
 */
function threadsOfSpace(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  space: { readonly environmentId: string; readonly projectId: string },
  orchestratorId: string | null,
  wholeProject: boolean,
) {
  return threads.filter(
    (thread) =>
      thread.environmentId === space.environmentId &&
      thread.projectId === space.projectId &&
      thread.id !== orchestratorId &&
      thread.archivedAt === null &&
      thread.lineage.sideChat !== true &&
      thread.lineage.workflowStep !== true &&
      (wholeProject ||
        thread.lineage.rootThreadId === orchestratorId ||
        (thread.source.tags ?? []).includes(COORDINATOR_TAG)),
  );
}

/** Each Space by its orchestrator, most recently active first. */
export function listSpaces(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  spaceProjects: ReadonlySet<string> = new Set(),
) {
  return threads
    .filter((thread) => thread.archivedAt === null && isCoordinatorThread(thread))
    .map((orchestrator) => {
      const own = threadsOfSpace(
        threads,
        orchestrator,
        orchestrator.id,
        spaceProjects.has(spaceProjectKey(orchestrator.environmentId, orchestrator.projectId)),
      );
      const states = own.map(spaceThreadState);
      const lastActivity = own.reduce(
        (latest, thread) => (thread.updatedAt > latest ? thread.updatedAt : latest),
        orchestrator.updatedAt,
      );
      return {
        orchestrator,
        threads: own,
        lastActivity,
        needsYou:
          states.filter((state) => state === "needs-you").length +
          (spaceThreadState(orchestrator) === "needs-you" ? 1 : 0),
        working:
          states.filter((state) => state === "working").length +
          (spaceThreadState(orchestrator) === "working" ? 1 : 0),
        inReview: states.filter((state) => state === "review").length,
      };
    })
    .toSorted((a, b) => b.lastActivity.localeCompare(a.lastActivity));
}

export type Space = ReturnType<typeof listSpaces>[number];

const SPACES_DIR = "spaces";

function separatorOf(root: string) {
  return root.includes("\\") && !root.includes("/") ? "\\" : "/";
}

/** A Space gets a folder of its own under the server's projects folder, so it never asks for one. */
export function spaceFolderPath(newProjectsRoot: string, name: string, taken: ReadonlySet<string>) {
  const sep = separatorOf(newProjectsRoot);
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "space";
  const root = newProjectsRoot.replace(/[\\/]+$/, "");
  let slug = base;
  for (let n = 2; taken.has(`${root}${sep}${SPACES_DIR}${sep}${slug}`); n += 1)
    slug = `${base}-${n}`;
  return `${root}${sep}${SPACES_DIR}${sep}${slug}`;
}

/** True when a project is a Space's own folder rather than a folder the user picked. */
export function isSpaceFolder(workspaceRoot: string, newProjectsRoot: string | null | undefined) {
  if (!newProjectsRoot) return false;
  const norm = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");
  return norm(workspaceRoot).startsWith(`${norm(newProjectsRoot)}/${SPACES_DIR}/`);
}

type SpaceProject = {
  readonly environmentId: string;
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly pinnedAt?: string | null | undefined;
  readonly archivedAt?: string | null | undefined;
};

/** Keys of the projects made as Spaces, in a folder of their own. */
export function spaceProjectKeys(
  projects: ReadonlyArray<Pick<SpaceProject, "environmentId" | "id" | "workspaceRoot">>,
  newProjectsRootOf: (environmentId: string) => string | null | undefined,
) {
  return new Set(
    projects
      .filter((project) =>
        isSpaceFolder(project.workspaceRoot, newProjectsRootOf(project.environmentId)),
      )
      .map((project) => spaceProjectKey(project.environmentId, project.id)),
  );
}

/**
 * Every Space, one per project: a project made as a Space, or an older folder project that has an
 * orchestrator. A Space with no message yet has no orchestrator.
 */
export function listSpaceEntries<P extends SpaceProject>(
  projects: ReadonlyArray<P>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  newProjectsRootOf: (environmentId: string) => string | null | undefined,
) {
  const spaceProjects = spaceProjectKeys(projects, newProjectsRootOf);
  const spaces = listSpaces(threads, spaceProjects);
  return projects
    .flatMap((project) => {
      const space = spaces.find(
        (candidate) =>
          candidate.orchestrator.environmentId === project.environmentId &&
          candidate.orchestrator.projectId === project.id,
      );
      const ownFolder = spaceProjects.has(spaceProjectKey(project.environmentId, project.id));
      // An older Space lives in a folder project of the user's; archiving that project is not
      // archiving the Space, so only a Space's own project shows as archived.
      if (!ownFolder && (!space || project.archivedAt != null)) return [];
      const own =
        space?.threads ??
        threadsOfSpace(
          threads,
          { environmentId: project.environmentId, projectId: project.id },
          null,
          ownFolder,
        );
      const states = own.map(spaceThreadState);
      const lastActivity = own.reduce(
        (latest, thread) => (thread.updatedAt > latest ? thread.updatedAt : latest),
        space && space.lastActivity > project.updatedAt ? space.lastActivity : project.updatedAt,
      );
      return [
        {
          project,
          orchestrator: space?.orchestrator ?? null,
          threads: own,
          lastActivity,
          needsYou: space?.needsYou ?? states.filter((state) => state === "needs-you").length,
          working: space?.working ?? states.filter((state) => state === "working").length,
          inReview: space?.inReview ?? states.filter((state) => state === "review").length,
          pinned: project.pinnedAt != null,
          archived: project.archivedAt != null,
          ownFolder,
        },
      ];
    })
    .toSorted((a, b) => b.lastActivity.localeCompare(a.lastActivity));
}

export type SpaceEntry<P extends SpaceProject = SpaceProject> = ReturnType<
  typeof listSpaceEntries<P>
>[number];

export type SpaceSort = "activity" | "name" | "created";

export function sortSpaceEntries<E extends { project: SpaceProject; lastActivity: string }>(
  entries: ReadonlyArray<E>,
  sort: SpaceSort,
) {
  if (sort === "name")
    return entries.toSorted((a, b) => a.project.title.localeCompare(b.project.title));
  if (sort === "created")
    return entries.toSorted((a, b) => b.project.createdAt.localeCompare(a.project.createdAt));
  return entries.toSorted((a, b) => b.lastActivity.localeCompare(a.lastActivity));
}
