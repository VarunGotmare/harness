import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { WorkspaceFolders } from "../workspace/WorkspaceFolders.ts";
import { leadScreenshotRoots } from "./leadScreenshotRoots.ts";

const threads: Record<string, { projectId: string; worktreePath: string | null }> = {
  lead: { projectId: "space", worktreePath: null },
  child: { projectId: "space", worktreePath: "/worktrees/child" },
  stranger: { projectId: "other", worktreePath: "/worktrees/stranger" },
};

const layer = Layer.mergeAll(
  Layer.mock(ThreadManagementService)({
    getThreadShell: (id) => Effect.succeed((threads[id] ?? null) as never),
  }),
  Layer.mock(ProjectService)({
    getById: (id) => Effect.succeedSome({ workspaceRoot: `/projects/${id}` } as never),
  }),
  Layer.mock(WorkspaceFolders)({
    forThread: ({ worktreePath }) =>
      Effect.succeed({
        folders: [
          {
            name: "app",
            path: worktreePath === null ? "/repos/app" : `${worktreePath}-repos/app`,
            isGitRepository: true,
          },
        ],
        extraRoots: [],
      }),
  }),
);

const roots = (sourceThreadId?: string, threadId = "lead") =>
  leadScreenshotRoots({
    _tag: "lead-screenshot",
    threadId: ThreadId.make(threadId),
    ...(sourceThreadId === undefined ? {} : { sourceThreadId: ThreadId.make(sourceThreadId) }),
    path: "x.png",
  });

it.effect("looks in the lead's folders, or only in the named child's own checkout", () =>
  Effect.gen(function* () {
    expect(yield* roots()).toEqual(["/projects/space", "/repos/app"]);
    // Never the project folder: its file of the same name is another image.
    expect(yield* roots("child")).toEqual(["/worktrees/child", "/worktrees/child-repos/app"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("gives nothing for a thread in another project or one that does not exist", () =>
  Effect.gen(function* () {
    expect(yield* roots("stranger")).toEqual([]);
    expect(yield* roots("gone")).toEqual([]);
    expect(yield* roots("child", "gone")).toEqual([]);
  }).pipe(Effect.provide(layer)),
);
