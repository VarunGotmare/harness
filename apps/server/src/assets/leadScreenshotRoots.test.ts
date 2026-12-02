import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { WorkspaceFolders } from "../workspace/WorkspaceFolders.ts";
import { locateLeadScreenshot, makeLeadScreenshotLookup } from "./leadScreenshotRoots.ts";

interface Thread {
  readonly parent?: string;
  readonly relationship?: "fork" | "subagent";
  readonly projectId?: string;
  readonly worktreePath?: string | null;
  readonly archived?: boolean;
  readonly tags?: ReadonlyArray<string>;
}

const threads: Record<string, Thread> = {
  main: { worktreePath: null, tags: ["vzn:coordinator"] },
  mainChild: { parent: "main" },
  mainSibling: { parent: "main" },
  lead: {},
  child: { parent: "lead" },
  grandchild: { parent: "child" },
  noWorktree: { parent: "lead", worktreePath: null },
  archived: { parent: "lead", archived: true },
  fork: { parent: "lead", relationship: "fork" },
  otherLead: {},
  otherChild: { parent: "otherLead" },
  otherArchivedLead: { archived: true },
  underArchived: { parent: "otherArchivedLead" },
  stranger: { projectId: "other" },
  strangerChild: { parent: "lead", projectId: "other" },
};

const shell = (id: string) => {
  const thread = threads[id];
  if (thread === undefined) return null;
  const parent = thread.parent ?? null;
  return {
    id,
    projectId: thread.projectId ?? "space",
    worktreePath: thread.worktreePath === undefined ? `/worktrees/${id}` : thread.worktreePath,
    archivedAt: thread.archived === true ? "2026-12-01" : null,
    tags: thread.tags ?? [],
    lineage: {
      parentThreadId: parent,
      relationshipToParent: parent === null ? null : (thread.relationship ?? "subagent"),
      rootThreadId: id,
    },
  };
};

const reads = Ref.makeUnsafe(0);
// How the next thread read goes wrong, if it does.
const trouble = Ref.makeUnsafe<"fails" | "missing" | null>(null);

const layer = Layer.mergeAll(
  Layer.mock(ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.gen(function* () {
        yield* Ref.update(reads, (count) => count + 1);
        const now = yield* Ref.getAndSet(trouble, null);
        if (now === "fails") return yield* Effect.fail(new Error("unreadable") as never);
        return (now === "missing" ? null : shell(id)) as never;
      }),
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

const resource = (threadId: string, sourceThreadId?: string, path = "x.png") => ({
  _tag: "lead-screenshot" as const,
  threadId: ThreadId.make(threadId),
  ...(sourceThreadId === undefined ? {} : { sourceThreadId: ThreadId.make(sourceThreadId) }),
  path,
});

const root = Effect.fnUntraced(function* (threadId: string, sourceThreadId?: string) {
  const lookup = yield* makeLeadScreenshotLookup;
  return (yield* lookup(resource(threadId, sourceThreadId)))?.workspaceRoot ?? null;
});

it.effect("looks in the card's own thread, or in the worktree of work it delegated", () =>
  Effect.gen(function* () {
    expect(yield* root("main")).toBe("/projects/space");
    expect(yield* root("lead")).toBe("/worktrees/lead");
    expect(yield* root("lead", "lead")).toBe("/worktrees/lead");
    expect(yield* root("lead", "child")).toBe("/worktrees/child");
    expect(yield* root("lead", "grandchild")).toBe("/worktrees/grandchild");
    expect(yield* root("main", "mainChild")).toBe("/worktrees/mainChild");
    // A Space's main chat leads the Space's top-level threads.
    expect(yield* root("main", "otherLead")).toBe("/worktrees/otherLead");
    expect(yield* root("main", "otherChild")).toBe("/worktrees/otherChild");
  }).pipe(Effect.provide(layer)),
);

it.effect("gives nothing for a thread the card has no claim to", () =>
  Effect.gen(function* () {
    for (const source of [
      "otherLead",
      "otherChild",
      "main",
      "fork",
      "archived",
      "noWorktree",
      "stranger",
      "strangerChild",
      "gone",
    ]) {
      expect(yield* root("lead", source), source).toBeNull();
    }
    expect(yield* root("main", "stranger")).toBeNull();
    expect(yield* root("main", "underArchived")).toBeNull();
    expect(yield* root("child", "lead")).toBeNull();
    // Work under a Space's main chat shows only its own.
    expect(yield* root("mainChild", "otherChild")).toBeNull();
    expect(yield* root("mainChild", "mainSibling")).toBeNull();
    expect(yield* root("gone", "child")).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("finds a thread's folders once for all the images of a card", () =>
  Effect.gen(function* () {
    const lookup = yield* makeLeadScreenshotLookup;
    yield* Ref.set(reads, 0);
    expect((yield* lookup(resource("lead", "child", "a.png")))?.relativePath).toBe("a.png");
    const first = yield* Ref.get(reads);
    expect((yield* lookup(resource("lead", "child", "b.png")))?.relativePath).toBe("b.png");
    expect(yield* Ref.get(reads)).toBe(first);
  }).pipe(Effect.provide(layer)),
);

it.effect("looks again after a lookup that failed or found nothing", () =>
  Effect.gen(function* () {
    for (const now of ["fails", "missing"] as const) {
      const lookup = yield* makeLeadScreenshotLookup;
      yield* Ref.set(trouble, now);
      expect(yield* lookup(resource("lead", "child"))).toBeNull();
      expect((yield* lookup(resource("lead", "child")))?.workspaceRoot).toBe("/worktrees/child");
    }
  }).pipe(Effect.provide(layer)),
);

it("looks in another repository only by its name", () => {
  const folders = {
    cwd: "/w/main",
    repositories: [
      { name: "main", path: "/w/main" },
      { name: "inner", path: "/w/main/inner" },
      { name: "app", path: "/r/app" },
      { name: "twice", path: "/r/1/twice" },
      { name: "twice", path: "/r/2/twice" },
    ],
  };
  const at = (path: string) => {
    const { workspaceRoot, relativePath } = locateLeadScreenshot(folders, path);
    return `${workspaceRoot} ${relativePath}`;
  };
  expect(at("./app/x.png")).toBe("/r/app x.png");
  expect(at("x.png")).toBe("/w/main x.png");
  expect(at("application/x.png")).toBe("/w/main application/x.png");
  for (const path of ["main/x.png", "inner/x.png", "twice/x.png"]) {
    expect(at(path)).toBe(`/w/main ${path}`);
  }
});
