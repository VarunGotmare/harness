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
// Folders and reports that count, and everything looked at to find them, such as images.
const REPORT_FOUND_MAX = 2_000;
const REPORT_SCAN_MAX = 20_000;
const REPORTS_MAX = 200;
const RULES_MAX_DEPTH = 3;
const RULES_MAX = 100;
const RULES_SCAN_MAX = 1_000;
// Claude follows links in a rules folder, so a few are followed, and never the same folder twice.
const RULES_LINKS_MAX = 20;
// Enough to see whether a file is blank or has a `paths:` header.
const HEAD_BYTES = 16 * 1024;
const REPORT_NAME = /\.(?:md|html?)$/i;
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

    const headOf = Effect.fn("SpaceContextFiles.headOf")(
      function* (file: string) {
        // Checked before opening: a pipe would wait for a writer that never comes.
        if ((yield* fileSystem.stat(file)).type !== "File") return "";
        const handle = yield* fileSystem.open(file, { flag: "r" });
        const head = yield* handle.readAlloc(HEAD_BYTES);
        return Option.isNone(head) ? "" : new TextDecoder().decode(head.value);
      },
      Effect.scoped,
      Effect.orElseSucceed(() => ""),
    );
    let truncated = false;
    const rules = Effect.fn("SpaceContextFiles.rules")(function* (top: string) {
      const found: Array<string> = [];
      const visited = new Set<string>();
      // Real folders first, so a linked one never uses up the limits before them.
      const folders = [{ folder: top, depth: 0 }];
      const linked: Array<{ readonly folder: string; readonly depth: number }> = [];
      let scanned = 0;
      let links = 0;
      for (;;) {
        const next = folders.shift() ?? linked.shift();
        if (next === undefined) break;
        const real = yield* fileSystem.realPath(next.folder).pipe(Effect.orElseSucceed(() => null));
        if (real === null || visited.has(real)) continue;
        visited.add(real);
        const names = yield* fileSystem
          .readDirectory(real)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        // Rules first, so other files never use up the limit before them.
        const rulesFirst = names.toSorted(
          (left, right) =>
            Number(right.endsWith(".md")) - Number(left.endsWith(".md")) || (left < right ? -1 : 1),
        );
        for (const name of rulesFirst) {
          if (scanned >= RULES_SCAN_MAX || found.length >= RULES_MAX) {
            truncated = true;
            return found.toSorted();
          }
          scanned += 1;
          const child = path.join(next.folder, name);
          const inReal = path.join(real, name);
          const target = yield* fileSystem.realPath(inReal).pipe(Effect.orElseSucceed(() => null));
          if (target === null) continue;
          const isLink = target !== inReal;
          if (visited.has(target)) continue;
          if (isLink && ++links > RULES_LINKS_MAX) {
            truncated = true;
            continue;
          }
          const info = yield* fileSystem.stat(target).pipe(Effect.option);
          if (Option.isNone(info)) continue;
          if (info.value.type === "Directory") {
            if (next.depth >= RULES_MAX_DEPTH) truncated = true;
            else (isLink ? linked : folders).push({ folder: child, depth: next.depth + 1 });
          } else if (info.value.type === "File" && name.endsWith(".md")) {
            if (!CONDITIONAL_RULE.test(yield* headOf(target))) found.push(child);
          }
        }
      }
      return found.toSorted();
    });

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
      if ((yield* headOf(file)).trim() === "") continue;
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
    return { files, truncated };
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
    return {
      sections,
      ...(root === null ? { files: [] } : yield* listClaudeInstructionFiles(root, home)),
    };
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
  if (realRoot === null) return { reports: [], truncated: false };

  // Whatever the path goes through resolves to itself, so no link leads out of the folder.
  const resolveInside = Effect.fn("SpaceContextFiles.resolveInside")(function* (relative: string) {
    const target = path.join(realRoot, relative);
    const real = yield* fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => null));
    return real === target && isWithinRoot(path, real, realRoot) ? real : null;
  });
  const titles = new Map<string, string>();
  let scanned = 0;
  let found = 0;
  let truncated = false;
  const scan: (relative: string, depth: number) => Effect.Effect<void> = Effect.fn(
    "SpaceContextFiles.scan",
  )(function* (relative: string, depth: number) {
    const folder = yield* resolveInside(relative);
    if (folder === null) return;
    const names = (yield* fileSystem
      .readDirectory(folder)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])))
      .filter((name) => !name.startsWith(".") && name !== "node_modules")
      .toSorted();
    // Reports are found by name, so no number of images in the folder hides one.
    for (const name of names.filter((entry) => REPORT_NAME.test(entry))) {
      if (found >= REPORT_FOUND_MAX) {
        truncated = true;
        return;
      }
      found += 1;
      titles.set(`${relative}/${name}`, name);
    }
    for (const name of names) {
      if (REPORT_NAME.test(name)) continue;
      if (scanned >= REPORT_SCAN_MAX || found >= REPORT_FOUND_MAX) {
        truncated = true;
        return;
      }
      scanned += 1;
      const info = yield* fileSystem.stat(path.join(folder, name)).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "Directory") continue;
      if (depth >= REPORT_MAX_DEPTH) {
        truncated = true;
        continue;
      }
      found += 1;
      yield* scan(`${relative}/${name}`, depth + 1);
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
  return {
    reports: reports
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, REPORTS_MAX),
    truncated: truncated || reports.length > REPORTS_MAX,
  };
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
  return yield* listReportFiles(root, cards);
});
