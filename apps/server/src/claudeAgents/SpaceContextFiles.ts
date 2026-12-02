import { ClaudeAgentsError, ProjectId, VznArtifactsError } from "@t3tools/contracts";
import { reportCards, reportPathWithin } from "@t3tools/shared/leadBlocks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { projectInstructionSections } from "./ClaudeAgentFiles.ts";

const REPORTS_FOLDER = "reports";
const REPORT_MAX_DEPTH = 4;
const REPORT_SCAN_MAX = 2_000;
const REPORTS_MAX = 200;
const RULES_MAX_DEPTH = 3;
// A rule with `paths:` loads only once the thread touches a matching file.
const CONDITIONAL_RULE = /^---\r?\n(?:(?!---)[^\n]*\n)*?paths:/;

const workspaceRootOf = Effect.fnUntraced(function* (projectId: string) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const row = yield* projects
    .get(ProjectId.make(projectId))
    .pipe(Effect.orElseSucceed(() => Option.none<ProjectStore.ProjectRow>()));
  return Option.getOrNull(row)?.workspaceRoot ?? null;
});

/**
 * The instruction files Claude Code loads for a thread in `cwd`: the folder's, those above it, and
 * the Claude home's. Linked repositories and a bare `AGENTS.md` add none, per its session records.
 */
export const listClaudeInstructionFiles = Effect.fn("SpaceContextFiles.listClaudeInstructionFiles")(
  function* (cwd: string, claudeHome: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const textOf = (file: string) =>
      fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    const rules = (folder: string, depth = 0): Effect.Effect<ReadonlyArray<string>> =>
      depth > RULES_MAX_DEPTH
        ? Effect.succeed([])
        : fileSystem.readDirectory(folder).pipe(
            Effect.orElseSucceed((): ReadonlyArray<string> => []),
            Effect.flatMap((names) =>
              Effect.forEach(names.toSorted(), (name) =>
                name.endsWith(".md")
                  ? Effect.map(textOf(path.join(folder, name)), (text) =>
                      CONDITIONAL_RULE.test(text) ? [] : [path.join(folder, name)],
                    )
                  : rules(path.join(folder, name), depth + 1),
              ),
            ),
            Effect.map((found) => found.flat()),
          );

    const root = path.resolve(cwd);
    const folders = [root];
    while (path.dirname(folders[0]!) !== folders[0]) folders.unshift(path.dirname(folders[0]!));
    const candidates = [
      path.join(claudeHome, "CLAUDE.md"),
      ...(yield* rules(path.join(claudeHome, "rules"))),
    ];
    for (const folder of folders) {
      candidates.push(
        path.join(folder, "CLAUDE.md"),
        path.join(folder, ".claude", "CLAUDE.md"),
        ...(yield* rules(path.join(folder, ".claude", "rules"))),
        path.join(folder, "CLAUDE.local.md"),
      );
    }
    const files: Array<{ readonly path: string; readonly relativePath: string | null }> = [];
    const seen = new Set<string>();
    for (const file of candidates) {
      if ((yield* textOf(file)).trim() === "") continue;
      // The home folder's `.claude/CLAUDE.md` is the user's own, reached twice.
      const real = yield* fileSystem.realPath(file).pipe(Effect.orElseSucceed(() => file));
      if (seen.has(real)) continue;
      seen.add(real);
      files.push({
        path: file,
        relativePath: isWithinRoot(path, file, root)
          ? path.relative(root, file).split(path.sep).join("/")
          : null,
      });
    }
    return files;
  },
);

export const listProjectInstructions = Effect.fn("SpaceContextFiles.listProjectInstructions")(
  function* (projectId: string) {
    const sections = yield* projectInstructionSections(projectId).pipe(
      Effect.mapError(
        () => new ClaudeAgentsError({ message: "The instructions could not be read." }),
      ),
    );
    const root = yield* workspaceRootOf(projectId);
    const home = yield* resolveClaudeHomePath({ homePath: "" }, process.env);
    return { sections, files: root === null ? [] : yield* listClaudeInstructionFiles(root, home) };
  },
);

/** The report files under `root`, newest first: those in `reports/`, and the ones `cards` open. */
export const listReportFiles = Effect.fn("SpaceContextFiles.listReportFiles")(function* (
  root: string,
  cards: ReadonlyArray<{ readonly title: string; readonly path: string }>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const realRoot = yield* fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => null));
  if (realRoot === null) return [];

  // Whatever the path goes through resolves to itself, so no link leads out of the folder.
  const resolveInside = Effect.fn("SpaceContextFiles.resolveInside")(function* (relative: string) {
    const target = path.join(realRoot, relative);
    const real = yield* fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => null));
    return real === target && isWithinRoot(path, real, realRoot) ? real : null;
  });
  const titles = new Map<string, string>();
  let scanned = 0;
  const scan: (relative: string, depth: number) => Effect.Effect<void> = Effect.fn(
    "SpaceContextFiles.scan",
  )(function* (relative: string, depth: number) {
    const folder = depth > REPORT_MAX_DEPTH ? null : yield* resolveInside(relative);
    if (folder === null) return;
    const names = yield* fileSystem
      .readDirectory(folder)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const name of names.toSorted()) {
      if (name.startsWith(".") || name === "node_modules" || scanned >= REPORT_SCAN_MAX) continue;
      scanned += 1;
      const child = `${relative}/${name}`;
      if (/\.(?:md|html?)$/i.test(name)) titles.set(child, name);
      else yield* scan(child, depth + 1);
    }
  });
  yield* scan(REPORTS_FOLDER, 0);
  for (const card of cards) {
    const relative =
      reportPathWithin(card.path, root) ?? reportPathWithin(card.path, realRoot) ?? null;
    // Names the same file as a scan does, so `./reports//x.md` is not a second row.
    if (relative !== null)
      titles.set(path.normalize(relative).split(path.sep).join("/"), card.title);
  }

  const reports: Array<{
    readonly path: string;
    readonly title: string;
    readonly updatedAt: string;
  }> = [];
  for (const [relative, title] of titles) {
    const file = yield* resolveInside(relative);
    if (file === null) continue;
    const info = yield* fileSystem.stat(file).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") continue;
    const modified = Option.getOrUndefined(info.value.mtime);
    if (modified === undefined) continue;
    reports.push({
      path: relative,
      title,
      updatedAt: DateTime.formatIso(DateTime.fromDateUnsafe(modified)),
    });
  }
  return reports
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, REPORTS_MAX);
});

const decodeMessageText = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ text: Schema.String })),
);

export const listSpaceReports = Effect.fn("SpaceContextFiles.listSpaceReports")(function* (
  projectId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const root = yield* workspaceRootOf(projectId);
  if (root === null) return { reports: [] };
  const rows = yield* sql<{ readonly payload: string }>`
    SELECT item.payload_json AS "payload"
    FROM orchestration_v2_projection_turn_items AS item
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = item.thread_id
    WHERE thread.project_id = ${projectId}
      AND thread.deleted_at IS NULL
      AND item.type = 'assistant_message'
      AND instr(item.payload_json, 'vzn-card') > 0
    ORDER BY item.updated_at
  `.pipe(
    Effect.mapError(() => new VznArtifactsError({ message: "The reports could not be read." })),
  );
  const cards = rows.flatMap((row) =>
    Option.match(decodeMessageText(row.payload), {
      onNone: () => [],
      onSome: ({ text }) => reportCards(text),
    }),
  );
  return { reports: yield* listReportFiles(root, cards) };
});
