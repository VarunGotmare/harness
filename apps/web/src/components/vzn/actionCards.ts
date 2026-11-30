import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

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

const TEST_COMMAND =
  /(^|[\s;&|])((npx|bunx|pnpm|yarn|npm|bun|vp)\s+(run\s+)?(test|vitest|jest)\b|vitest\b|jest\b|pytest\b|cargo\s+test\b|go\s+test\b|bun\s+test\b|vp\s+test\b|playwright\s+test\b)/;

function fromCommand(
  item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
): ActionCard | null {
  const command = item.input;
  const output = item.output ?? "";
  const status = commandStatus(item);

  if (/\bgh\s+pr\s+create\b/.test(command)) {
    const url = firstMatch(/(https:\/\/\S+\/pull\/\d+)/, output);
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
        firstMatch(/->\s*(\S+)/, output) ??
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
      name:
        firstMatch(/migration\s+new\s+([\w-]+)/, command) ??
        firstMatch(/Applying migration\s+(\S+)/, output),
      sql: null,
      applied: !created && status === "done",
    };
  }
  if (TEST_COMMAND.test(command)) {
    const passed = firstMatch(/(\d+)\s+(?:tests?\s+)?passed/i, output);
    const failed = firstMatch(/(\d+)\s+(?:tests?\s+)?failed/i, output);
    return {
      kind: "tests",
      status,
      passed: passed === null ? null : Number(passed),
      failed: failed === null ? null : Number(failed),
      command: command.trim(),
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
    const version = firstMatch(/"version"\s*:\s*(\d+)/, result);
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
    const url = firstMatch(/(https:\/\/[^"\s]+\/pull\/\d+)/, output);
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
      name: text(field(item.input, "name")),
      sql: text(field(item.input, "query")),
      applied: status === "done",
    };
  }
  return null;
}

/** The card a tool call or command deserves, or null when a plain log row fits it. */
export function actionCardFor(item: OrchestrationV2TurnItem | undefined): ActionCard | null {
  if (item?.type === "command_execution") return fromCommand(item);
  if (item?.type === "dynamic_tool") return fromTool(item);
  return null;
}
