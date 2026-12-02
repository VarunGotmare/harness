import type { OrchestrationV2PlanStep, OrchestrationV2TurnItem } from "@t3tools/contracts";

import {
  actionCardFor,
  SETUP_SEGMENT,
  TEST_COMMAND,
  type ActionCard,
  type ActionStatus,
} from "@t3tools/shared/actionCards";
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

/** At most this many check rows show before "N more"; failures and running runs always show. */
const MAX_VISIBLE_CHECKS = 3;

const isFailing = (card: TestRunCard) => card.status === "failed" || (card.failed ?? 0) > 0;
const isPassing = (card: TestRunCard) => card.status === "done" && !isFailing(card);

export interface CheckCandidate<T> {
  readonly suite: TestRunSuite<T>;
  /** The suite's newest run. */
  readonly card: TestRunCard;
  /** Where the suite's newest run sits in the turn: a higher number ran later. */
  readonly order: number;
}

export interface CheckRow<T> extends CheckCandidate<T> {
  /** The area the row counts toward: its own, or the only area of the turn for an unnamed run. */
  readonly area: string | null;
  /** The run was narrowed to some files or tests, so it says less than a whole-suite run. */
  readonly narrowed: boolean;
}

export interface ImportantChecks<T> {
  /** The rows shown by default, in the order their areas first ran. */
  readonly visible: ReadonlyArray<CheckRow<T>>;
  /** Everything else, behind "N more". */
  readonly hidden: ReadonlyArray<CheckRow<T>>;
}

const latestOf = <T>(rows: ReadonlyArray<CheckRow<T>>): CheckRow<T> =>
  rows.reduce((latest, row) => (row.order > latest.order ? row : latest));

/**
 * The checks worth a row: one per area, with its newest whole-suite result (else its newest run).
 * Narrowed re-runs hide behind "N more", except one that is running or failed with no broader run
 * of its area passing since, so a failure never hides. An unnamed "Tests" run joins the turn's
 * only area. Passing area rows past {@link MAX_VISIBLE_CHECKS} hide too, the oldest first.
 */
export function importantChecks<T>(
  candidates: ReadonlyArray<CheckCandidate<T>>,
): ImportantChecks<T> {
  const named = new Set(candidates.flatMap((entry) => (entry.card.area ? [entry.card.area] : [])));
  const onlyArea = named.size === 1 ? [...named][0]! : null;
  const groups = new Map<string, CheckRow<T>[]>();
  for (const entry of candidates) {
    const area = entry.card.area ?? onlyArea;
    const row = { ...entry, area, narrowed: testRunTarget(entry.card.command) !== "" };
    const group = groups.get(area ?? "");
    if (group === undefined) groups.set(area ?? "", [row]);
    else group.push(row);
  }
  const shown = new Set<CheckRow<T>>();
  const optional: CheckRow<T>[] = [];
  // Each area's own row leads its narrowed runs.
  const ordered: CheckRow<T>[] = [];
  for (const rows of groups.values()) {
    const whole = rows.filter((row) => !row.narrowed);
    const primary = latestOf(whole.length > 0 ? whole : rows);
    ordered.push(primary, ...rows.filter((row) => row !== primary));
    if (isPassing(primary.card)) optional.push(primary);
    else shown.add(primary);
    for (const row of rows) {
      if (row === primary) continue;
      const settled = whole.some((other) => other.order > row.order && isPassing(other.card));
      if (row.card.status === "running" || (isFailing(row.card) && !settled)) shown.add(row);
    }
  }
  const room = Math.max(0, MAX_VISIBLE_CHECKS - shown.size);
  for (const row of optional.toSorted((a, b) => b.order - a.order).slice(0, room)) shown.add(row);
  return {
    visible: ordered.filter((row) => shown.has(row)),
    hidden: ordered.filter((row) => !shown.has(row)),
  };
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
