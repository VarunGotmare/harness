import { type AssetResource, ThreadId } from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import { isSpaceOrchestrator, relaysToSpace } from "../orchestration-v2/spaceUpdates.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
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
 * The folders of the thread whose images a card may show. Without a named thread that is the card's
 * own. A named thread must be open, in the same project, and work delegated by the card's thread, or
 * work in a Space whose main chat the card is in. It must also have its own worktree: the project folder's file of the same name is another image.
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
  if (sourceThreadId !== undefined && sourceThreadId !== threadId) {
    const sourceChain = yield* ancestry(sourceThreadId);
    const [named] = sourceChain;
    const top = sourceChain.at(-1);
    if (named === undefined || top === undefined) return null;
    if (named.archivedAt !== null || named.projectId !== card.projectId) return null;
    if (named.worktreePath === null) return null;
    const related =
      sourceChain.slice(1).some((shell) => shell.id === card.id) ||
      (isSpaceOrchestrator(card) && top.projectId === card.projectId && relaysToSpace(top));
    if (!related) return null;
    source = named;
  }
  const cwd =
    source.worktreePath ??
    Option.getOrUndefined(yield* projects.getById(source.projectId))?.workspaceRoot;
  if (cwd === undefined) return null;
  const { folders } = yield* workspaceFolders.forThread({
    projectId: source.projectId,
    worktreePath: source.worktreePath,
  });
  return {
    cwd,
    repositories: folders.map(({ name, path }) => ({ name, path })),
  } satisfies ThreadFolders;
});

/**
 * A path is inside the thread's working folder, unless it starts with the name of exactly one of
 * the thread's other repositories: then it is inside that one, and never looked for elsewhere.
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

/** Looks a card's images up; a reply's many images share one lookup of their thread's folders. */
export const makeLeadScreenshotLookup = Effect.gen(function* () {
  const context = yield* Effect.context<
    | ThreadManagementService.ThreadManagementService
    | ProjectService.ProjectService
    | WorkspaceFolders.WorkspaceFolders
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
    return folders === null ? null : locateLeadScreenshot(folders, resource.path);
  });
});
