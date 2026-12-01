import type { OrchestrationV2PlanStep, OrchestrationV2TurnItem } from "@t3tools/contracts";

import {
  actionCardFor,
  SETUP_SEGMENT,
  TEST_COMMAND,
  type ActionCard,
  type ActionStatus,
} from "./actionCards";
import { commandPhrase, type CommandPhrase, type LiveTranslate } from "./liveStatus";

export type TestRunCard = Extract<ActionCard, { kind: "tests" }>;

/** The test card a command deserves, or null for any other command or tool. */
export function testRunCard(item: OrchestrationV2TurnItem | undefined): TestRunCard | null {
  const card = actionCardFor(item);
  return card?.kind === "tests" ? card : null;
}

/** "Server tests passed", or "1 failed" whenever the counts show a failure, whatever the exit code. */
export function testRunTitle(card: TestRunCard, gt: LiveTranslate): string {
  if (card.status === "running") {
    return card.area ? gt("Running {area} tests", { area: card.area }) : gt("Running tests");
  }
  if ((card.failed ?? 0) > 0) return gt("{failed} failed", { failed: card.failed ?? 0 });
  if (card.status === "failed") {
    return card.area ? gt("{area} tests failed", { area: card.area }) : gt("Tests failed");
  }
  return card.area ? gt("{area} tests passed", { area: card.area }) : gt("Tests passed");
}

/** Where a run ran, in words, for a row that lists several runs. */
export function testRunName(card: TestRunCard, gt: LiveTranslate): string {
  return card.area ? gt("{area} tests", { area: card.area }) : gt("Tests");
}

/** "524 passed · 1 failed", or null before the run reports counts. */
export function testRunCounts(card: TestRunCard, gt: LiveTranslate): string | null {
  if (card.passed === null && card.failed === null) return null;
  if (!card.failed) return gt("{passed} passed", { passed: card.passed ?? 0 });
  return gt("{passed} passed · {failed} failed", {
    passed: card.passed ?? 0,
    failed: card.failed,
  });
}

export interface TestRunsSummary {
  readonly runs: number;
  /** The newest run, whose counts are the headline: it says where the work ended up. */
  readonly latest: TestRunCard;
  readonly status: ActionStatus;
}

/** One line for a turn's test runs: how many ran, and how the newest one went. */
export function summarizeTestRuns(cards: ReadonlyArray<TestRunCard>): TestRunsSummary | null {
  const latest = cards.at(-1);
  if (latest === undefined) return null;
  const running = cards.some((card) => card.status === "running");
  return { runs: cards.length, latest, status: running ? "running" : latest.status };
}

/** Flags whose value narrows a run to some tests: a name pattern or a test project. */
const TARGET_FLAG =
  /^(?:-t|-k|-g|--grep|--testNamePattern|--test-name-pattern|--project|--filter)$/;

/**
 * What a run narrowed itself to: the files, filters and name patterns after its test command, in
 * order, or "" for a whole-suite run. `--project unit`, `foo.test.ts` and `-t "name"` all count.
 */
export function testRunTarget(command: string): string {
  const segment = command
    .split(/&&|\|\||;|\n|\|/)
    .map((part) => part.trim())
    .find((part) => part.length > 0 && !SETUP_SEGMENT.test(part) && TEST_COMMAND.test(` ${part}`));
  if (segment === undefined) return "";
  const match = TEST_COMMAND.exec(` ${segment}`)!;
  const rest = ` ${segment}`.slice(match.index + match[0].length);
  const tokens = rest.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const targets: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (/[<>]/.test(token) || token === "run" || token === "--") continue;
    const [flag, inline] = token.split(/=(.*)/s);
    if (TARGET_FLAG.test(flag!)) {
      const value = inline ?? tokens[++index];
      if (value !== undefined) targets.push(`${flag} ${value.replace(/^["']|["']$/g, "")}`);
      continue;
    }
    if (token.startsWith("-")) continue;
    // After another flag a bare word is likely its value (`--reporter dot`); a path is still a target.
    const previous = tokens[index - 1];
    if (previous?.startsWith("-") && !previous.includes("=") && !/[/.]/.test(token)) continue;
    targets.push(token.replace(/^["']|["']$/g, ""));
  }
  return targets.join(" ");
}

/**
 * Runs of the same suite share a key: where they ran ("Server") and what they narrowed to, so a
 * one-file re-run gets its own row instead of hiding a failed full run.
 */
function testRunSuiteKey(card: TestRunCard): string {
  return `${card.area ?? ""}\u0000${testRunTarget(card.command)}`;
}

/** A short label for a narrowed run: file names without their folders. */
export function testRunTargetLabel(card: TestRunCard): string | null {
  const target = testRunTarget(card.command);
  if (target === "") return null;
  return target
    .split(" ")
    .map((part) => part.split("/").at(-1)!)
    .join(" ");
}

export interface TestRunSuite<T> {
  readonly key: string;
  /** Every run of this suite, oldest first; the last one is the suite's result. */
  readonly runs: ReadonlyArray<T>;
}

/**
 * A turn's test runs, one entry per suite in the order each suite first ran, so re-running the
 * same tests updates one row instead of adding another.
 */
export function groupTestRunsBySuite<T>(
  entries: ReadonlyArray<T>,
  cardOf: (entry: T) => TestRunCard | null,
): ReadonlyArray<TestRunSuite<T>> {
  const suites = new Map<string, T[]>();
  for (const entry of entries) {
    const card = cardOf(entry);
    if (card === null) continue;
    const key = testRunSuiteKey(card);
    const runs = suites.get(key);
    if (runs === undefined) suites.set(key, [entry]);
    else runs.push(entry);
  }
  return [...suites].map(([key, runs]) => ({ key, runs }));
}

/** How a set of suites stands, from each one's newest run: any running, else any failed. */
export function checksStatus(latest: ReadonlyArray<TestRunCard>): ActionStatus | null {
  if (latest.length === 0) return null;
  if (latest.some((card) => card.status === "running")) return "running";
  if (latest.some((card) => card.status === "failed" || (card.failed ?? 0) > 0)) return "failed";
  return "done";
}

export interface LiveActivityItem {
  readonly id: string;
  readonly item: OrchestrationV2TurnItem;
}

export interface LiveActivity {
  /** The run's checklist: the agent's own, else the one built from its progress lines. */
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
  /** The steps come from progress lines because the agent kept no task list. */
  readonly fallback: boolean;
  /** The step the agent is on: the running one, else the next pending one. */
  readonly step: { readonly index: number; readonly text: string } | null;
  /** The newest command, judged by what it does; never its raw text. */
  readonly command: { readonly phrase: CommandPhrase; readonly running: boolean } | null;
  /** Each test run of the turn, oldest first. */
  readonly tests: ReadonlyArray<LiveActivityItem>;
}

/**
 * What the running turn is doing, for the card pinned above the composer: its checklist step, its
 * newest command and its test runs. Null when the turn has none of them.
 */
export function deriveLiveActivity(
  items: ReadonlyArray<LiveActivityItem>,
  fallbackSteps: ReadonlyArray<OrchestrationV2PlanStep> = [],
): LiveActivity | null {
  let steps: ReadonlyArray<OrchestrationV2PlanStep> = [];
  let command: LiveActivity["command"] = null;
  const tests: LiveActivityItem[] = [];
  for (const entry of items) {
    const { item } = entry;
    if (item.type === "todo_list") steps = item.steps;
    if (item.type !== "command_execution") continue;
    command = {
      phrase: commandPhrase(item.input),
      running: ["idle", "pending", "running", "waiting"].includes(item.status),
    };
    if (testRunCard(item) !== null) tests.push(entry);
  }
  // The agent's own task list wins as soon as it has one.
  const fallback = steps.length === 0 && fallbackSteps.length > 0;
  if (fallback) steps = fallbackSteps;
  if (steps.length === 0 && command === null) return null;
  const index =
    steps.findIndex((step) => step.status === "running") >= 0
      ? steps.findIndex((step) => step.status === "running")
      : steps.findIndex((step) => step.status === "pending");
  const current = index >= 0 ? steps[index] : undefined;
  return {
    steps,
    fallback,
    step: current === undefined ? null : { index, text: current.text },
    command,
    tests,
  };
}
