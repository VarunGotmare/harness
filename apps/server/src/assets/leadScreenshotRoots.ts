import type { AssetResource } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";

/**
 * The folders a lead's screenshots card may show images from, in the order they are tried: the
 * named thread's own checkout (its worktree and that task folder's checkouts, or the project folder
 * and its tracked folders when it has none). Empty for a thread in another project. A removed
 * worktree never falls back to the project, whose file of the same name is another image.
 */
export const leadScreenshotRoots = Effect.fn("leadScreenshotRoots")(
  function* (resource: Extract<AssetResource, { readonly _tag: "lead-screenshot" }>) {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectService.ProjectService;
    const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
    const lead = yield* threads.getThreadShell(resource.threadId);
    if (lead === null) return [];
    const source =
      resource.sourceThreadId === undefined || resource.sourceThreadId === resource.threadId
        ? lead
        : yield* threads.getThreadShell(resource.sourceThreadId);
    if (source === null || source.projectId !== lead.projectId) return [];
    const cwd =
      source.worktreePath ??
      Option.getOrUndefined(yield* projects.getById(source.projectId))?.workspaceRoot;
    if (cwd === undefined) return [];
    const { folders } = yield* workspaceFolders.forThread({
      projectId: source.projectId,
      worktreePath: source.worktreePath,
    });
    return [...new Set([cwd, ...folders.map((folder) => folder.path)])];
  },
  Effect.orElseSucceed((): ReadonlyArray<string> => []),
);
