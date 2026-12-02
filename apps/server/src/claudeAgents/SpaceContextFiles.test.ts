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

      const files = yield* listClaudeInstructionFiles(space, `${home}/.claude`);
      expect(
        files
          .filter((file) => file.path.startsWith(home))
          .map((file) => file.relativePath ?? file.path.slice(home.length)),
      ).toEqual(["/.claude/CLAUDE.md", "/spaces/CLAUDE.md", "CLAUDE.md", ".claude/rules/style.md"]);
    }),
  );
});

effectIt.layer(NodeServices.layer)("listReportFiles", (it) => {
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
      expect((yield* listReportFiles(root, cards)).map(({ path, title }) => [path, title])).toEqual(
        [
          ["reports/0.5.7-check/v1.2/page.html", "page.html"],
          ["notes/plan.md", "The plan"],
          ["reports/old.md", "Old findings"],
        ],
      );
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

      const reports = yield* listReportFiles(root, [
        { title: "Link", path: "elsewhere/secret.md" },
        { title: "Up", path: `../${outside.split("/").at(-1)}/secret.md` },
        { title: "Absolute", path: `${outside}/secret.md` },
      ]);
      expect(reports.map((report) => report.path)).toEqual(["reports/ok.md"]);

      const linkedRoot = yield* tempFolder;
      yield* fileSystem.symlink(outside, `${linkedRoot}/reports`);
      expect(yield* listReportFiles(linkedRoot, [])).toEqual([]);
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
