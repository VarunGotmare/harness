// @effect-diagnostics nodeBuiltinImport:off - mkfifo has no Effect API, and 21,000 files are quicker to make in sync.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { reportCards } from "@t3tools/shared/leadBlocks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect } from "vite-plus/test";

import { VznHomeDirectory } from "../vznHome.ts";
import {
  projectInstructionSections,
  readProjectNotes,
  updateProjectMemory,
  writeProjectNotes,
} from "./ClaudeAgentFiles.ts";
import { listClaudeInstructionFiles, listReportFiles } from "./SpaceContextFiles.ts";

const tempFolder = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-space-context-" }),
  );
});

const write = Effect.fnUntraced(function* (file: string, text: string, at?: number) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
  yield* fileSystem.writeFileString(file, text);
  if (at !== undefined) yield* fileSystem.utimes(file, at, at);
});

effectIt.layer(NodeServices.layer)("listClaudeInstructionFiles", (it) => {
  it.effect("lists what Claude loads in a Space and leaves linked repositories out", () =>
    Effect.gen(function* () {
      const home = yield* tempFolder;
      const space = `${home}/spaces/vzn`;
      yield* write(`${home}/.claude/CLAUDE.md`, "user");
      yield* write(`${home}/spaces/CLAUDE.md`, "parent");
      yield* write(`${space}/CLAUDE.md`, "space");
      yield* write(`${space}/AGENTS.md`, "not read by Claude");
      yield* write(`${space}/.claude/rules/style.md`, "rule");
      yield* write(`${space}/.claude/rules/web.md`, "---\npaths: web/**\n---\nonly for web files");
      yield* write(`${space}/CLAUDE.local.md`, " \n");
      yield* write(`${space}/inner/CLAUDE.md`, "loads only once touched");
      yield* write(`${home}/repos/harness/CLAUDE.md`, "linked");

      const { files } = yield* listClaudeInstructionFiles(space, `${home}/.claude`);
      expect(
        files
          .filter((file) => file.path.startsWith(home))
          .map((file) => file.relativePath ?? file.path.slice(home.length)),
      ).toEqual(["/.claude/CLAUDE.md", "/spaces/CLAUDE.md", "CLAUDE.md", ".claude/rules/style.md"]);
    }),
  );
});

effectIt.layer(NodeServices.layer)("a rules folder", (it) => {
  it.effect("is read within limits: links, cycles, pipes and huge files", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const home = yield* tempFolder;
      const outside = yield* tempFolder;
      const rules = `${home}/space/.claude/rules`;
      yield* write(`${rules}/a.md`, "a");
      yield* write(`${rules}/sub/z.md`, "z");
      yield* write(`${outside}/shared/one.md`, "a linked rule Claude loads too");
      yield* Effect.forEach(
        Array.from({ length: 400 }, (_, index) => index),
        (index) => write(`${outside}/large/${String(index).padStart(3, "0")}.md`, "many"),
        { concurrency: 20 },
      );
      yield* fileSystem.symlink(`${outside}/shared`, `${rules}/shared`);
      yield* fileSystem.symlink(`${outside}/shared`, `${rules}/shared-again`);
      yield* fileSystem.symlink(rules, `${rules}/loop`);
      yield* fileSystem.symlink(`${outside}/gone`, `${rules}/dangling`);
      const huge = yield* fileSystem.open(`${rules}/huge.md`, { flag: "w" });
      yield* huge.writeAll(new TextEncoder().encode("huge"));
      yield* huge.truncate(4 * 1024 * 1024 * 1024);
      NodeChildProcess.execFileSync("mkfifo", [`${rules}/pipe.md`, `${home}/space/CLAUDE.md`]);

      const list = listClaudeInstructionFiles(`${home}/space`, `${home}/.claude`).pipe(
        Effect.map(({ files, truncated }) => ({
          files: files.flatMap((file) => file.relativePath ?? []),
          truncated,
        })),
      );
      expect(yield* list).toEqual({
        files: ["a.md", "huge.md", "shared/one.md", "sub/z.md"].map(
          (file) => `.claude/rules/${file}`,
        ),
        truncated: false,
      });

      yield* fileSystem.symlink(`${outside}/large`, `${rules}/0-large`);
      const limited = yield* list;
      expect(limited.truncated).toBe(true);
      expect(limited.files).toHaveLength(100);
      // The Space's own rules come before a linked folder's.
      expect(limited.files).toContain(".claude/rules/sub/z.md");
    }).pipe(Effect.scoped),
  );
});

effectIt.layer(NodeServices.layer)("listReportFiles", (it) => {
  it.effect("finds a report behind thousands of images", () =>
    Effect.gen(function* () {
      const root = yield* tempFolder;
      yield* Effect.forEach(
        Array.from({ length: 2_100 }, (_, index) => index),
        (index) => write(`${root}/reports/shot-${index}.png`, ""),
        { concurrency: 20 },
      );
      yield* write(`${root}/reports/zz.md`, "last by name");
      const { reports, truncated } = yield* listReportFiles(root, []);
      expect(reports.map((report) => report.path)).toEqual(["reports/zz.md"]);
      expect(truncated).toBe(false);
    }),
  );

  it.effect("lists reports and card files newest first, once each", () =>
    Effect.gen(function* () {
      const root = yield* tempFolder;
      yield* write(`${root}/reports/old.md`, "old", 1_000);
      yield* write(`${root}/reports/0.5.7-check/v1.2/page.html`, "page", 3_000);
      yield* write(`${root}/reports/check/shot.png`, "png", 9_000);
      yield* write(`${root}/reports/.draft.md`, "hidden", 9_000);
      yield* write(`${root}/notes/plan.md`, "plan", 2_000);
      yield* write(`${root}/notes/other.md`, "no card opens it", 9_000);

      const cards = reportCards(
        [
          "```vzn-card",
          '{"type":"report","title":"The plan","summary":"x","path":"notes/plan.md"}',
          "```",
          "```vzn-card",
          `{"type":"report","title":"Old findings","summary":"x","path":"${root}/reports/old.md"}`,
          "```",
          "```vzn-card",
          '{"type":"report","title":"Missing","summary":"x","path":"reports/gone.md"}',
          "```",
        ].join("\n"),
      );
      expect(
        (yield* listReportFiles(root, cards)).reports.map(({ path, title }) => [path, title]),
      ).toEqual([
        ["reports/0.5.7-check/v1.2/page.html", "page.html"],
        ["notes/plan.md", "The plan"],
        ["reports/old.md", "Old findings"],
      ]);
    }),
  );

  it.effect(
    "finds a report beside more images than the scan limit, and says it was cut short",
    () =>
      Effect.gen(function* () {
        const root = yield* tempFolder;
        yield* write(`${root}/reports/zz.md`, "last by name");
        yield* Effect.sync(() => {
          for (let index = 0; index < 21_000; index += 1)
            NodeFS.writeFileSync(`${root}/reports/shot-${index}.png`, "");
        });
        const { reports, truncated } = yield* listReportFiles(root, []);
        expect(reports.map((report) => report.path)).toEqual(["reports/zz.md"]);
        expect(truncated).toBe(true);
      }),
  );

  it.effect("never follows a link or a path out of the folder", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const outside = yield* tempFolder;
      const root = yield* tempFolder;
      yield* write(`${outside}/secret.md`, "secret");
      yield* write(`${root}/reports/ok.md`, "ok");
      yield* fileSystem.symlink(`${outside}/secret.md`, `${root}/reports/secret.md`);
      yield* fileSystem.symlink(outside, `${root}/reports/linked`);
      yield* fileSystem.symlink(outside, `${root}/elsewhere`);

      const { reports } = yield* listReportFiles(root, [
        { title: "Link", path: "elsewhere/secret.md" },
        { title: "Up", path: `../${outside.split("/").at(-1)}/secret.md` },
        { title: "Absolute", path: `${outside}/secret.md` },
      ]);
      expect(reports.map((report) => report.path)).toEqual(["reports/ok.md"]);

      const linkedRoot = yield* tempFolder;
      yield* fileSystem.symlink(outside, `${linkedRoot}/reports`);
      expect((yield* listReportFiles(linkedRoot, [])).reports).toEqual([]);
    }),
  );
});

describe("project notes", () => {
  effectIt.layer(
    Layer.merge(
      NodeServices.layer,
      Layer.effect(VznHomeDirectory, tempFolder).pipe(Layer.provide(NodeServices.layer)),
    ),
  )((it) => {
    it.effect("a stale edit or settings save never overwrites memory.md", () =>
      Effect.gen(function* () {
        const projectId = "project-1";
        const update = (edit: Parameters<typeof updateProjectMemory>[0]["edit"]) =>
          updateProjectMemory({ projectId, edit });
        yield* update({ kind: "append", line: "One" });
        const opened = (yield* readProjectNotes(projectId)).memory;
        yield* update({ kind: "append", line: "Two from a thread" });

        yield* update({ kind: "line", line: "- One", index: 0, text: "First" });
        const stale = yield* Effect.flip(
          update({ kind: "line", line: "- One", index: 0, text: "Uno" }),
        );
        expect(stale.message).toContain("changed");
        yield* Effect.flip(update({ kind: "replace", memory: "mine", expected: opened }));

        const saved = yield* writeProjectNotes({
          projectId,
          ...(yield* readProjectNotes(projectId)),
          instructions: "Use pnpm",
          memory: opened,
          keepMemory: true,
        });
        expect(saved).toMatchObject({
          instructions: "Use pnpm",
          memory: "- First\n- Two from a thread\n",
        });
      }),
    );

    it.effect("concurrent saves never lose an edit or report a lost one as saved", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        for (let round = 0; round < 30; round += 1) {
          const projectId = `race-${round}`;
          const update = (edit: Parameters<typeof updateProjectMemory>[0]["edit"]) =>
            updateProjectMemory({ projectId, edit });
          yield* update({ kind: "append", line: "Base" });
          const notes = yield* readProjectNotes(projectId);
          const [, , replaced] = yield* Effect.all(
            [
              update({ kind: "append", line: "From a thread" }),
              writeProjectNotes({ projectId, ...notes, instructions: "Hi", keepMemory: true }),
              Effect.result(
                update({ kind: "replace", memory: "- Mine\n", expected: notes.memory }),
              ),
              update({ kind: "append", line: "From another" }),
            ],
            { concurrency: "unbounded" },
          );
          const { memory } = yield* readProjectNotes(projectId);
          expect(memory).toContain("- From a thread");
          expect(memory).toContain("- From another");
          expect(memory.includes("- Mine")).toBe(replaced._tag === "Success");
        }
        const home = yield* VznHomeDirectory;
        expect(
          (yield* fileSystem.readDirectory(`${home}/project-notes/race-0`)).toSorted(),
        ).toEqual(["instructions.md", "memory.md", "project.json"]);
      }),
    );

    it.effect("tells the rules every thread gets from the main chat's", () =>
      Effect.gen(function* () {
        const sections = yield* projectInstructionSections("project-1");
        const mainChatOnly = sections.filter((section) => section.mainChatOnly);
        expect(mainChatOnly.map((section) => section.key)).toEqual(["space", "lead"]);
        expect(sections.map((section) => section.key)).toContain("artifacts");
        expect(sections.map((section) => section.key)).not.toContain("project");
      }),
    );
  });
});
