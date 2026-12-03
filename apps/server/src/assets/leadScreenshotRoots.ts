import { type AssetResource, ThreadId } from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { cardFilePath } from "@t3tools/shared/leadPaths";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { isSpaceOrchestrator, relaysToSpace } from "../orchestration-v2/spaceUpdates.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { toHostDrivePath } from "../workspace/hostDrivePath.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";

type LeadScreenshot = Extract<AssetResource, { readonly _tag: "lead-screenshot" }>;

/** Where one card image is: a folder it must stay inside, and its path in that folder. */
export interface LeadScreenshotLocation {
  readonly workspaceRoot: string;
  readonly relativePath: string;
}

interface ThreadFolders {
  readonly cwd: string;
  readonly repositories: ReadonlyArray<{ readonly name: string; readonly path: string }>;
}

const MAX_ANCESTORS = 16;
const CACHE_TTL = Duration.seconds(10);

const ancestry = Effect.fnUntraced(function* (threadId: ThreadId) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const chain = [];
  let next: ThreadId | null = threadId;
  while (next !== null && chain.length < MAX_ANCESTORS) {
    const shell: Effect.Success<ReturnType<typeof threads.getThreadShell>> =
      yield* threads.getThreadShell(next);
    if (shell === null) break;
    chain.push(shell);
    // A fork starts from a thread's history; only delegated work belongs to its parent.
    next = shell.lineage.relationshipToParent === "subagent" ? shell.lineage.parentThreadId : null;
  }
  return chain;
});

/**
 * The folders a card's images may be in, in the order they are tried: the named thread's, the card's
 * own, then the project's. A named thread must be open, in the same project, and work delegated by
 * the card's thread, or work in a Space whose main chat the card is in. Another thread is no reason
 * to show a file of the same name, so its card finds images only by absolute path.
 */
const threadFolders = Effect.fnUntraced(function* (
  threadId: ThreadId,
  sourceThreadId: ThreadId | undefined,
) {
  const projects = yield* ProjectService.ProjectService;
  const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const card = yield* threads.getThreadShell(threadId);
  if (card === null) return null;
  let source = card;
  let related = true;
  if (sourceThreadId !== undefined && sourceThreadId !== threadId) {
    const sourceChain = yield* ancestry(sourceThreadId);
    const [named] = sourceChain;
    const top = sourceChain.at(-1);
    related =
      named !== undefined &&
      top !== undefined &&
      named.archivedAt === null &&
      named.projectId === card.projectId &&
      (sourceChain.slice(1).some((shell) => shell.id === card.id) ||
        (isSpaceOrchestrator(card) && top.projectId === card.projectId && relaysToSpace(top)));
    if (related && named !== undefined) source = named;
  }
  const projectRoot = Option.getOrUndefined(yield* projects.getById(card.projectId))?.workspaceRoot;
  const searches: Array<ThreadFolders> = [];
  for (const worktreePath of new Set([source.worktreePath, card.worktreePath, null])) {
    const cwd = worktreePath ?? projectRoot;
    if (cwd === undefined) continue;
    const { folders } = yield* workspaceFolders.forThread({
      projectId: card.projectId,
      worktreePath,
    });
    searches.push({ cwd, repositories: folders.map(({ name, path }) => ({ name, path })) });
  }
  return { searches, relative: related };
});

/**
 * A path is inside the thread's working folder, unless it starts with the name of exactly one of
 * the thread's other repositories: then it is inside that one.
 */
export function locateLeadScreenshot(folders: ThreadFolders, path: string): LeadScreenshotLocation {
  const relativePath = path.replace(/^(?:\.\/)+/, "");
  const named = folders.repositories.filter(
    ({ name, path: folder }) =>
      relativePath.startsWith(`${name}/`) &&
      folder !== folders.cwd &&
      !folder.startsWith(`${folders.cwd}/`),
  );
  const [repository] = named;
  return repository !== undefined && named.length === 1
    ? {
        workspaceRoot: repository.path,
        relativePath: relativePath.slice(repository.name.length + 1),
      }
    : { workspaceRoot: folders.cwd, relativePath };
}

/**
 * The first of a card's folders that holds the file, with links resolved: a file whose real place is
 * outside every one of them is not found.
 */
const findLeadScreenshot = Effect.fnUntraced(function* (
  access: Effect.Success<ReturnType<typeof threadFolders>>,
  value: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const named = cardFilePath(value);
  if (access === null || named === null) return null;
  const requested = expandHomePath(yield* toHostDrivePath(named), yield* HostProcess.HomeDirectory);
  if (isNetworkPath(requested)) return null;
  const real = (path: string) =>
    fileSystem.realPath(path).pipe(Effect.orElseSucceed((): string | null => null));
  const within = Effect.fnUntraced(function* (folder: string, path: string) {
    const [root, file] = yield* Effect.all([real(folder), real(path)]);
    if (root === null || file === null) return null;
    const relativePath = pathService.relative(root, file);
    return relativePath === "" ||
      relativePath === ".." ||
      relativePath.startsWith(`..${pathService.sep}`) ||
      pathService.isAbsolute(relativePath)
      ? null
      : { workspaceRoot: root, relativePath };
  });
  const roots = [
    ...new Set(
      access.searches.flatMap(({ cwd, repositories }) => [
        cwd,
        ...repositories.map((folder) => folder.path),
      ]),
    ),
  ];
  if (pathService.isAbsolute(requested)) {
    for (const root of roots) {
      const found = yield* within(root, requested);
      if (found !== null) return found;
    }
    return null;
  }
  if (!access.relative) return null;
  for (const search of access.searches) {
    const { workspaceRoot, relativePath } = locateLeadScreenshot(search, requested);
    const found = yield* within(workspaceRoot, pathService.join(workspaceRoot, relativePath));
    if (found !== null) return found;
  }
  for (const search of access.searches) {
    const inRepositories = yield* Effect.forEach(search.repositories, ({ path }) =>
      within(path, pathService.join(path, requested)),
    );
    const found = inRepositories.filter((location) => location !== null);
    // Two repositories with a file of this name: neither is known to be the one meant.
    if (found.length > 0) return found.length === 1 ? (found[0] ?? null) : null;
  }
  return null;
});

/** Looks a card's images up; a reply's many images share one lookup of their thread's folders. */
export const makeLeadScreenshotLookup = Effect.gen(function* () {
  const context = yield* Effect.context<
    | ThreadManagementService.ThreadManagementService
    | ProjectService.ProjectService
    | WorkspaceFolders.WorkspaceFolders
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
  >();
  const cache = yield* Cache.makeWith(
    (key: string) => {
      const [threadId, sourceThreadId] = key.split("\n");
      return threadFolders(
        ThreadId.make(threadId ?? ""),
        sourceThreadId ? ThreadId.make(sourceThreadId) : undefined,
      ).pipe(Effect.provide(context));
    },
    {
      capacity: 64,
      // A thread that was not found or a failed read is looked up again for the next image.
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value !== null ? CACHE_TTL : Duration.zero,
    },
  );
  return Effect.fn("leadScreenshotLocation")(function* (resource: LeadScreenshot) {
    const folders = yield* Cache.get(
      cache,
      `${resource.threadId}\n${resource.sourceThreadId ?? ""}`,
    ).pipe(Effect.orElseSucceed(() => null));
    return yield* findLeadScreenshot(folders, resource.path).pipe(Effect.provide(context));
  });
});
