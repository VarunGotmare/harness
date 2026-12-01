import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

export type LiveVerb =
  | "thinking"
  | "researching"
  | "writing"
  | "running"
  | "delegating"
  | "planning";

export interface TaskLive {
  readonly verb: LiveVerb;
  readonly detail: string;
  /** Plan steps done out of all, when the agent made a plan. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly runOrdinal: number | null;
  readonly tokens: number;
}

/** `gt` from gt-react, narrowed to what the status line needs so it can be faked in tests. */
export type LiveTranslate = (text: string, variables?: Record<string, string | number>) => string;

type TurnItem = OrchestrationV2ThreadProjection["turnItems"][number];

const clip = (text: string, max = 48) => {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

export type CommandPhrase =
  | "tests"
  | "install"
  | "commit"
  | "push"
  | "pull-request"
  | "build"
  | "check"
  | "github"
  | "read"
  | "other";

const SETUP_SEGMENT =
  /^(?:cd|export|source|\.|nvm|set|unset|eval|corepack|fnm|asdf|mise|true|echo)\b|^[A-Za-z_][A-Za-z0-9_]*=/;

/** The shell segments that do the work, without `cd`, `export PATH=…` and other setup. */
function workSegments(command: string): string[] {
  return command
    .split(/&&|\|\||;|\n|\|/)
    .map((segment) => segment.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, ""))
    .filter((segment) => segment.length > 0 && !SETUP_SEGMENT.test(segment));
}

const PACKAGE_MANAGER = String.raw`(?:pnpm|npm|yarn|bun|vp|npx|pnpx|bunx)`;
const PATTERNS: ReadonlyArray<readonly [CommandPhrase, RegExp]> = [
  ["commit", /^git\b.*\bcommit\b/],
  ["push", /^git\b.*\bpush\b/],
  ["pull-request", /^gh\s+pr\b/],
  ["github", /^(?:gh\s+(?:api|run|issue|repo|release|workflow)|curl|wget)\b/],
  [
    "tests",
    new RegExp(
      String.raw`^(?:${PACKAGE_MANAGER}\s+(?:(?:run|exec)\s+|-\S+\s+(?:\S+\s+)?)*(?:test|vitest|jest|playwright\s+test)\b|vitest|jest|pytest|mocha|go\s+test|cargo\s+test)\b`,
    ),
  ],
  [
    "install",
    new RegExp(
      String.raw`^(?:${PACKAGE_MANAGER}\s+(?:install|i|add|ci)\b|pip3?\s+install|brew\s+install|cargo\s+add)`,
    ),
  ],
  [
    "build",
    new RegExp(
      String.raw`^(?:${PACKAGE_MANAGER}\s+(?:(?:run|exec)\s+|-\S+\s+(?:\S+\s+)?)*(?:build|dist)\S*|tsc\b|vite\s+build|cargo\s+build|make\b|go\s+build)`,
    ),
  ],
  [
    "check",
    new RegExp(
      String.raw`^(?:${PACKAGE_MANAGER}\s+(?:(?:run|exec)\s+|-\S+\s+(?:\S+\s+)?)*(?:typecheck|lint|fmt|format|check)\S*|oxlint|eslint|prettier|oxfmt|biome)\b`,
    ),
  ],
  [
    "read",
    /^(?:grep|rg|ag|find|fd|cat|head|tail|less|ls|tree|wc|sed\s+-n|awk|jq|git\s+(?:log|diff|show|status|blame|grep|branch))\b/,
  ],
];

/** The kind of work a shell command does, judged from its working segments, never shown raw. */
export function commandPhrase(command: string): CommandPhrase {
  const segments = workSegments(command);
  for (const [phrase, pattern] of PATTERNS) {
    if (segments.some((segment) => pattern.test(segment))) return phrase;
  }
  return "other";
}

export function commandPhraseText(phrase: CommandPhrase, gt: LiveTranslate): string {
  switch (phrase) {
    case "tests":
      return gt("Running tests");
    case "install":
      return gt("Installing packages");
    case "commit":
      return gt("Committing");
    case "push":
      return gt("Pushing");
    case "pull-request":
      return gt("Working on the PR");
    case "build":
      return gt("Building");
    case "check":
      return gt("Checking the code");
    case "github":
      return gt("Checking GitHub");
    case "read":
      return gt("Reading code");
    case "other":
      return gt("Running a command");
  }
}

/** An agent's own summary of a command reads well; anything that looks like shell text does not. */
function readableDescription(description: string | undefined): string | null {
  // Zero-width and bidi controls can hide or reorder text, so they never reach the screen.
  const text = clip((description ?? "").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, ""));
  if (text.length === 0) return null;
  if (/[$`|;&<>{}]|=\S|\/[\w.-]+\/|~\//.test(text)) return null;
  return text;
}

const QUIET_ITEMS = new Set<TurnItem["type"]>([
  "user_message",
  "checkpoint",
  "notification",
  "reasoning",
]);

/**
 * The item the status line describes: the latest one that shows work. Reasoning and finished
 * narration between two tool calls of the same turn keep the previous tool, so the line does not
 * fall back to "Thinking" between calls.
 */
function currentItem(items: ReadonlyArray<TurnItem>): TurnItem | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.type === "user_message") return undefined;
    if (QUIET_ITEMS.has(item.type)) continue;
    if (item.type === "assistant_message" && item.status !== "running") continue;
    if (item.type === "todo_list") continue;
    return item;
  }
  return undefined;
}

/** The step a running plan is on, as "Running tests · step 3/5". */
function planStepDetail(
  projection: OrchestrationV2ThreadProjection,
  gt: LiveTranslate,
): string | null {
  const plan = projection.turnItems.findLast((item) => item.type === "todo_list");
  if (plan?.type !== "todo_list" || plan.steps.length === 0) return null;
  const latestRun = projection.runs.at(-1);
  if (latestRun !== undefined && plan.runId !== null && plan.runId !== latestRun.id) return null;
  const index = plan.steps.findIndex((step) => step.status === "running");
  const step = plan.steps[index];
  if (step === undefined) return null;
  return gt("{step} · step {current}/{total}", {
    step: clip(step.text, 40),
    current: index + 1,
    total: plan.steps.length,
  });
}

/** What a running task is doing right now, in words a person reads at a glance. */
export function liveFromProjection(
  projection: OrchestrationV2ThreadProjection,
  gt: LiveTranslate,
): TaskLive {
  const items = projection.turnItems;
  const plan = items.findLast((item) => item.type === "todo_list");
  const progress =
    plan?.type === "todo_list" && plan.steps.length > 0
      ? {
          done: plan.steps.filter((step) => step.status === "completed").length,
          total: plan.steps.length,
        }
      : null;
  const runOrdinal = projection.runs.at(-1)?.ordinal ?? null;
  const tokens = projection.providerTurns.reduce(
    (sum, turn) => sum + (turn.tokenUsage?.outputTokens ?? 0) + (turn.tokenUsage?.inputTokens ?? 0),
    0,
  );
  const base = { progress, runOrdinal, tokens };
  const latest = currentItem(items);
  const step = planStepDetail(projection, gt);
  const status = (verb: LiveVerb, detail: string): TaskLive => ({
    ...base,
    verb,
    detail: step ?? detail,
  });
  switch (latest?.type) {
    case "web_search": {
      const sources = latest.results?.length ?? 0;
      return status(
        "researching",
        sources > 0
          ? gt("Searching the web · {count} sources", { count: sources })
          : gt("Searching the web"),
      );
    }
    case "file_search":
      return status("researching", gt("Reading code"));
    case "file_change":
      return status("writing", gt("Editing {file}", { file: baseName(latest.fileName) }));
    case "command_execution":
      return status(
        "running",
        readableDescription(latest.description) ??
          commandPhraseText(commandPhrase(latest.input), gt),
      );
    case "dynamic_tool":
      return status("running", gt("Using a tool"));
    case "subagent":
    case "thread_created":
      return status("delegating", gt("Coordinating the crew"));
    case "assistant_message":
      return status("writing", gt("Writing the answer"));
    case undefined:
      return step !== null || items.at(-1)?.type === "todo_list"
        ? status("planning", gt("Planning the task"))
        : status("thinking", gt("Thinking it through"));
    default:
      return status("thinking", gt("Thinking it through"));
  }
}

/** How long a status stays on screen before a different one may replace it. */
export const LIVE_HOLD_MS = 2500;

export interface HeldLive {
  readonly verb: LiveVerb;
  readonly detail: string;
  /** When this verb and detail first appeared on screen. */
  readonly since: number;
}

/**
 * How long to wait before `next` may replace the status on screen, or null when it says the same
 * thing. A status stays at least `holdMs`, so fast tool calls do not flicker the line; the numbers
 * (progress, run, tokens) are never held.
 */
export function holdDelay(
  shown: HeldLive | null,
  next: Pick<TaskLive, "verb" | "detail">,
  now: number,
  holdMs = LIVE_HOLD_MS,
): number | null {
  if (shown === null) return 0;
  if (shown.verb === next.verb && shown.detail === next.detail) return null;
  return Math.max(0, shown.since + holdMs - now);
}

/** The live status with the held verb and detail in place of the newest ones. */
export function withHeld(live: TaskLive, shown: HeldLive | null): TaskLive {
  return shown === null ? live : { ...live, verb: shown.verb, detail: shown.detail };
}
