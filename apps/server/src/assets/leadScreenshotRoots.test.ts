// @effect-diagnostics nodeBuiltinImport:off - real folders, links and file names.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { WorkspaceFolders } from "../workspace/WorkspaceFolders.ts";
import { locateLeadScreenshot, makeLeadScreenshotLookup } from "./leadScreenshotRoots.ts";

const base = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "lead-screenshots-")),
);
afterAll(() => NodeFS.rmSync(base, { recursive: true, force: true }));
const at = (path: string) => NodePath.join(base, path);
const put = (path: string, size = 3) => {
  NodeFS.mkdirSync(NodePath.dirname(at(path)), { recursive: true });
  NodeFS.writeFileSync(at(path), Buffer.alloc(size, 1));
};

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
for (const id of Object.keys(threads)) {
  for (const name of ["x.png", "a.png", "b.png"]) put(`worktrees/${id}/${name}`);
}
put("projects/space/x.png");

const shell = (id: string) => {
  const thread = threads[id];
  if (thread === undefined) return null;
  const parent = thread.parent ?? null;
  return {
    id,
    projectId: thread.projectId ?? "space",
    worktreePath: thread.worktreePath === undefined ? at(`worktrees/${id}`) : thread.worktreePath,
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
    getById: (id) => Effect.succeedSome({ workspaceRoot: at(`projects/${id}`) } as never),
  }),
  Layer.mock(WorkspaceFolders)({
    forThread: ({ worktreePath }) =>
      Effect.succeed({
        folders: [
          {
            name: "app",
            path: worktreePath === null ? at("repos/app") : `${worktreePath}-repos/app`,
            isGitRepository: true,
          },
          { name: "site", path: at("repos/site"), isGitRepository: true },
        ],
        extraRoots: [],
      }),
  }),
  NodeServices.layer,
  Layer.succeed(HostProcess.HomeDirectory, base),
);

const resource = (threadId: string, sourceThreadId?: string, path = "x.png") => ({
  _tag: "lead-screenshot" as const,
  threadId: ThreadId.make(threadId),
  ...(sourceThreadId === undefined ? {} : { sourceThreadId: ThreadId.make(sourceThreadId) }),
  path,
});

const root = Effect.fnUntraced(function* (threadId: string, sourceThreadId?: string) {
  const lookup = yield* makeLeadScreenshotLookup;
  const found = yield* lookup(resource(threadId, sourceThreadId));
  return found === null ? null : found.workspaceRoot.slice(base.length);
});

const find = Effect.fnUntraced(function* (path: string, threadId = "lead", source?: string) {
  const lookup = yield* makeLeadScreenshotLookup;
  const found = yield* lookup(resource(threadId, source, path));
  return found === null
    ? null
    : NodePath.join(found.workspaceRoot, found.relativePath).slice(base.length + 1);
});

it.effect("looks in the card's own thread, or in the worktree of work it delegated", () =>
  Effect.gen(function* () {
    expect(yield* root("main")).toBe("/projects/space");
    expect(yield* root("lead")).toBe("/worktrees/lead");
    expect(yield* root("lead", "lead")).toBe("/worktrees/lead");
    expect(yield* root("lead", "child")).toBe("/worktrees/child");
    expect(yield* root("lead", "grandchild")).toBe("/worktrees/grandchild");
    // Delegated work without its own checkout is in the project's folder.
    expect(yield* root("lead", "noWorktree")).toBe("/projects/space");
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
      expect((yield* lookup(resource("lead", "child")))?.workspaceRoot).toBe(at("worktrees/child"));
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
  const place = (path: string) => {
    const { workspaceRoot, relativePath } = locateLeadScreenshot(folders, path);
    return `${workspaceRoot} ${relativePath}`;
  };
  expect(place("./app/x.png")).toBe("/r/app x.png");
  expect(place("x.png")).toBe("/w/main x.png");
  expect(place("application/x.png")).toBe("/w/main application/x.png");
  for (const path of ["main/x.png", "inner/x.png", "twice/x.png"]) {
    expect(place(path)).toBe(`/w/main ${path}`);
  }
});

it.effect("finds an absolute, ~ or file:// path inside the chat's folders", () =>
  Effect.gen(function* () {
    put("projects/space/reports/update cards/01 héros.png");
    const path = "projects/space/reports/update cards/01 héros.png";
    expect(yield* find(at(path))).toBe(path);
    expect(yield* find(`~/${path}`)).toBe(path);
    expect(yield* find(`file://${encodeURI(at(path))}`)).toBe(path);
    // A thread the card has no claim to still shows a file this chat may read.
    expect(yield* find(at(path), "lead", "gone")).toBe(path);
    expect(yield* find("x.png", "lead", "gone")).toBeNull();
    expect(yield* find(at("worktrees/stranger/x.png"))).toBeNull();
    expect(yield* find("/etc/hosts.png")).toBeNull();
    expect(yield* find(at("projects/space"))).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("follows links, and refuses one that leaves the chat's folders", () =>
  Effect.gen(function* () {
    put("secret/x.png");
    NodeFS.symlinkSync(at("secret/x.png"), at("worktrees/lead/leak.png"));
    NodeFS.symlinkSync(at("secret"), at("worktrees/lead/leaks"));
    NodeFS.symlinkSync(at("projects/space/x.png"), at("worktrees/lead/inside.png"));
    for (const path of ["leak.png", "leaks/x.png", at("worktrees/lead/leak.png")]) {
      expect(yield* find(path), path).toBeNull();
    }
    expect(yield* find(at("worktrees/lead/inside.png"))).toBe("projects/space/x.png");
  }).pipe(Effect.provide(layer)),
);

it.effect("tries the worktree, then the chat's folder, then its repositories", () =>
  Effect.gen(function* () {
    put("repos/site/only-site.png");
    put("repos/site/reports/y.png");
    put("projects/space/reports/y.png");
    put("repos/app/twice.png");
    put("repos/site/twice.png");
    expect(yield* find("x.png", "lead", "child")).toBe("worktrees/child/x.png");
    expect(yield* find("reports/y.png", "lead", "child")).toBe("projects/space/reports/y.png");
    expect(yield* find("only-site.png")).toBe("repos/site/only-site.png");
    expect(yield* find("site/only-site.png")).toBe("repos/site/only-site.png");
    expect(yield* find("twice.png", "main")).toBeNull();
    expect(yield* find("nowhere.png")).toBeNull();
    expect(yield* find("../lead/x.png", "child")).toBeNull();
  }).pipe(Effect.provide(layer)),
);
