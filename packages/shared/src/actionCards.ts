import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

import { shortCardLine } from "./cardTaps.ts";

export type ActionStatus = "running" | "done" | "failed";

export type ActionCard =
  | {
      readonly kind: "push";
      readonly status: ActionStatus;
      readonly branch: string | null;
      readonly commits: string | null;
    }
  | {
      readonly kind: "pr";
      readonly status: ActionStatus;
      readonly url: string | null;
      readonly number: string | null;
      readonly title: string | null;
    }
  | {
      readonly kind: "deploy";
      readonly status: ActionStatus;
      readonly url: string | null;
      readonly production: boolean;
      readonly log: string | null;
    }
  | {
      readonly kind: "migration";
      readonly status: ActionStatus;
      readonly name: string | null;
      readonly sql: string | null;
      readonly applied: boolean;
    }
  | {
      readonly kind: "tests";
      readonly status: ActionStatus;
      readonly passed: number | null;
      readonly failed: number | null;
      readonly command: string;
      /** Where the tests ran ("Server" for apps/server), shown instead of the raw command. */
      readonly area: string | null;
    }
  | {
      readonly kind: "memory";
      readonly status: ActionStatus;
      readonly line: string;
      readonly reason: string | null;
    }
  | {
      readonly kind: "artifact";
      readonly status: ActionStatus;
      readonly command: string;
      readonly id: string | null;
      readonly version: number | null;
      readonly title: string | null;
      readonly type: ArtifactType | null;
      readonly error: string | null;
    };

const ARTIFACT_TYPES = ["html", "markdown", "code", "svg", "mermaid", "react"] as const;
type ArtifactType = (typeof ARTIFACT_TYPES)[number];
const artifactType = (value: unknown): ArtifactType | null =>
  ARTIFACT_TYPES.find((candidate) => candidate === value) ?? null;

const stringify = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
};

const field = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const firstMatch = (pattern: RegExp, source: string) => pattern.exec(source)?.[1] ?? null;

const lastLines = (output: string, count: number) => {
  const lines = output.trimEnd().split("\n");
  const tail = lines.slice(-count).join("\n").trim();
  return tail === "" ? null : tail;
};

const RUNNING: ReadonlySet<string> = new Set(["idle", "pending", "running", "waiting"]);
const FAILED: ReadonlySet<string> = new Set(["failed", "cancelled", "interrupted"]);

function commandStatus(
  item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
): ActionStatus {
  if (RUNNING.has(item.status)) return "running";
  if (FAILED.has(item.status) || item.outputIndicatesFailure || (item.exitCode ?? 0) !== 0) {
    return "failed";
  }
  return "done";
}

function toolStatus(
  item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
): ActionStatus {
  if (RUNNING.has(item.status)) return "running";
  if (FAILED.has(item.status)) return "failed";
  return "done";
}

export const TEST_COMMAND =
  /(^|[\s;&|])((npx|bunx|pnpm|yarn|npm|bun|vp)\s+(run\s+)?(test|vitest|jest)\b|vitest\b|jest\b|pytest\b|cargo\s+test\b|go\s+test\b|bun\s+test\b|vp\s+test\b|playwright\s+test\b)/;

export const SETUP_SEGMENT =
  /^(?:cd|export|source|\.|nvm|set|unset|eval|corepack|fnm|asdf|mise|true|echo)\b|^[A-Za-z_][A-Za-z0-9_]*=/;

const titleCase = (word: string) =>
  word
    .split(/[-_]/)
    .filter((part) => part.length > 0)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");

/** The app or package a path points into, like "Server" for apps/server/src/x.test.ts. */
function workspaceArea(path: string): string | null {
  const match = /(?:^|\/)(?:apps|packages|services|libs|crates)\/([\w.-]+)/.exec(path);
  return match ? titleCase(match[1]!) : null;
}

/**
 * Where a test run ran, like "Server", or null when the command does not say. Environment and
 * PATH setup, `cd` and pipes are never shown; only this name is.
 */
export function testRunArea(command: string): string | null {
  const segments = command
    .split(/&&|\|\||;|\n|\|/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  let area: string | null = null;
  for (const segment of segments) {
    const cd = /^cd\s+(\S+)/.exec(segment);
    if (cd) {
      const sibling = /^\.\.\/([\w-]+)\/?$/.exec(cd[1]!);
      area = workspaceArea(cd[1]!) ?? (sibling ? titleCase(sibling[1]!) : area);
    }
    if (SETUP_SEGMENT.test(segment) || !TEST_COMMAND.test(` ${segment}`)) continue;
    // `--project` names a test project (unit, browser), not where the tests live.
    const filter = /--(?:filter|workspace|dir|cwd|root)[= ](\S+)/.exec(segment);
    const target = filter?.[1]?.replace(/^["'@]|["']$/g, "").replace(/^[\w-]+\//, "");
    const fromTarget =
      target === undefined
        ? null
        : (workspaceArea(target) ?? (/^[\w-]+$/.test(target) ? titleCase(target) : null));
    const fromFile = segment
      .split(/\s+/)
      .map(workspaceArea)
      .find((found) => found !== null);
    area = fromTarget ?? fromFile ?? area;
    break;
  }
  return area;
}

// bun prints "3 pass" / "1 fail", vitest and jest "3 passed" / "1 failed".
const OUTCOME_WORDS = { passed: "passed|pass", failed: "failed|fail" } as const;

/**
 * A count from test output. One command can run several suites, each ending in a vitest-style
 * "Tests  8 passed (8)" line; those add up. Other runners report one count, so the first is used.
 */
function testCount(output: string, outcome: "passed" | "failed"): number | null {
  const pattern = new RegExp(
    String.raw`(\d{1,9})\s{1,20}(?:tests?\s{1,20})?(?:${OUTCOME_WORDS[outcome]})\b`,
    "i",
  );
  const summaries = output
    .split("\n")
    .filter((line) => /^\s*Tests\s{1,20}\d/.test(line))
    .map((line) => pattern.exec(line)?.[1]);
  const counted = summaries.filter((count) => count !== undefined);
  if (counted.length > 0) return counted.reduce((sum, count) => sum + Number(count), 0);
  if (summaries.length > 0) return null;
  const first = firstMatch(pattern, output);
  return first === null ? null : Number(first);
}

/**
 * Whether test output reports a failure in any form a runner prints it: an uppercase FAIL line
 * (jest, vitest, go's "FAIL pkg" and "--- FAIL: TestX"), or vitest's error-only summary
 * ("Errors  1 error", "Unhandled Errors") when no test count fails.
 */
const TEST_FAILURE_SIGNAL =
  /^[ \t]{0,20}(?:---\s{1,20})?FAIL\b|^[ \t]{0,20}Errors\s{1,20}[1-9]\d{0,9}\s{1,20}errors?\b|Unhandled (?:Errors?|Rejections?)\b/m;

function fromCommand(
  item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
): ActionCard | null {
  const command = item.input;
  const output = item.output ?? "";
  const status = commandStatus(item);

  if (/\bgh\s+pr\s+create\b/.test(command)) {
    const url = firstMatch(/(https:\/\/\S{1,400}\/pull\/\d{1,20})/, output);
    return {
      kind: "pr",
      status,
      url,
      number: url ? firstMatch(/\/pull\/(\d+)/, url) : null,
      title: firstMatch(/--title[= ]+["']([^"']+)["']/, command),
    };
  }
  if (/\bgit\s+push\b/.test(command)) {
    return {
      kind: "push",
      status,
      branch:
        firstMatch(/->\s{0,20}(\S+)/, output) ??
        firstMatch(/git\s+push\s+(?:-\S+\s+)*\S+\s+(?:HEAD:)?([^\s;&|]+)/, command),
      commits: firstMatch(/\b([0-9a-f]{7,}\.\.[0-9a-f]{7,})\b/, output),
    };
  }
  if (
    /\bvercel\b/.test(command) &&
    !/\bvercel\s+(env|link|login|whoami|logs|ls|list|inspect|--version|-v|--help|help)\b/.test(
      command,
    )
  ) {
    return {
      kind: "deploy",
      status,
      url: firstMatch(/(https:\/\/[\w.-]+\.vercel\.app\S*)/, output),
      production: /--prod\b/.test(command),
      log: status === "failed" ? lastLines(output, 6) : null,
    };
  }
  if (/\bsupabase\s+(db\s+push|migration\s+(up|new|repair))\b/.test(command)) {
    const created = /\bmigration\s+new\b/.test(command);
    return {
      kind: "migration",
      status,
      name: shortCardLine(
        firstMatch(/migration\s+new\s+([\w-]+)/, command) ??
          firstMatch(/Applying migration\s{1,20}(\S+)/, output),
      ),
      sql: null,
      applied: !created && status === "done",
    };
  }
  if (TEST_COMMAND.test(command)) {
    const passedCount = testCount(output, "passed");
    const failedCount = testCount(output, "failed");
    return {
      kind: "tests",
      // A command piped through `tail` or `grep` exits 0 even when tests fail; the output decides.
      status:
        status !== "running" && ((failedCount ?? 0) > 0 || TEST_FAILURE_SIGNAL.test(output))
          ? "failed"
          : status,
      passed: passedCount,
      failed: failedCount,
      command: command.trim(),
      area: testRunArea(command),
    };
  }
  return null;
}

function fromTool(
  item: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
): ActionCard | null {
  const name = (item.toolName ?? "").toLowerCase();
  const output = stringify(item.output);
  const status = toolStatus(item);

  if (/(?:^|[./]|__)memory_suggest$/.test(name)) {
    const line = text(field(item.input, "line"));
    return line === null
      ? null
      : { kind: "memory", status, line: line.trim(), reason: text(field(item.input, "reason")) };
  }
  if (/(?:^|[./]|__)artifact$/.test(name)) {
    const command = text(field(item.input, "command")) ?? "create";
    // MCP results arrive as JSON inside a text block, so quotes may be escaped once.
    const result = output.replace(/\\"/g, '"');
    // The tool returns its failures as results: `{ code, message }` instead of `{ id, version }`.
    const id = firstMatch(/"id"\s*:\s*"([a-z0-9-]+)"/, result);
    const version = firstMatch(/"version"\s{0,20}:\s{0,20}(\d+)/, result);
    // Until the settled output loads the wire carries none, which is not a failure.
    const failed = status === "failed" || (status === "done" && result !== "" && id === null);
    return {
      kind: "artifact",
      status: failed ? "failed" : status,
      command,
      id: id ?? text(field(item.input, "id")),
      version: version === null ? null : Number(version),
      title: firstMatch(/"title"\s*:\s*"([^"]*)"/, result) ?? text(field(item.input, "title")),
      type: artifactType(
        firstMatch(/"type"\s*:\s*"(html|markdown|code|svg|mermaid|react)"/, result) ??
          field(item.input, "type"),
      ),
      error: failed ? firstMatch(/"message"\s*:\s*"([^"]*)"/, result) : null,
    };
  }
  if (name.includes("create_pull_request") || name.includes("pull_request_create")) {
    const url = firstMatch(/(https:\/\/[^"\s]{1,400}\/pull\/\d{1,20})/, output);
    return {
      kind: "pr",
      status,
      url,
      number: url ? firstMatch(/\/pull\/(\d+)/, url) : null,
      title: text(field(item.input, "title")),
    };
  }
  if (name.includes("vercel") && name.includes("deploy") && !name.includes("list")) {
    return {
      kind: "deploy",
      status,
      url: firstMatch(/(https:\/\/[\w.-]+\.vercel\.app[^"\s]*)/, output),
      production: field(item.input, "target") === "production",
      log: null,
    };
  }
  if (name.includes("supabase") && name.includes("apply_migration")) {
    return {
      kind: "migration",
      status,
      name: shortCardLine(text(field(item.input, "name"))),
      sql: text(field(item.input, "query")),
      applied: status === "done",
    };
  }
  return null;
}

/** The card a tool call or command deserves, or null when a plain log row fits it. */
// Turn items are immutable: a new revision is a new object. Remembering each item's card keeps a
// running turn from rescanning every command's full output on each render.
const cardByItem = new WeakMap<OrchestrationV2TurnItem, ActionCard | null>();

export function actionCardFor(item: OrchestrationV2TurnItem | undefined): ActionCard | null {
  if (item === undefined) return null;
  const cached = cardByItem.get(item);
  if (cached !== undefined) return cached;
  const card =
    item.type === "command_execution"
      ? fromCommand(item)
      : item.type === "dynamic_tool"
        ? fromTool(item)
        : null;
  cardByItem.set(item, card);
  return card;
}
