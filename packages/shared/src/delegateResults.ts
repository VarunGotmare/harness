import { leadBlocksToMarkdown } from "@t3tools/shared/leadBlocks";
import { parsePullRequestLine } from "./pullRequestLine.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Parses the message the server sends a parent thread when its delegated tasks finish
 * (`delegatedCompletionWakeDetail` in the server's Orchestrator), so the timeline can show each
 * result as a compact card instead of a wall of text. Anything it cannot read stays a plain message.
 */

/** Matches `DELEGATE_CHOICES_FENCE` in provider-core's orchestration instructions. */
const DELEGATE_CHOICES_FENCE = "vzn-choices";

const DELEGATE_SUMMARY_LINES = 3;
const SUMMARY_LINE_MAX_CHARS = 240;

export type DelegateResultStatus = "completed" | "failed" | "cancelled" | "interrupted";
const STATUSES: ReadonlyArray<DelegateResultStatus> = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
];

// Plain text only: one line, no angle brackets, so a label can never read as markup.
const PlainLine = (max: number) =>
  Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\r\n<>]*$/),
  );

// Only the label: a button sends exactly what it shows, so there is no hidden reply text.
const DelegateChoiceOptionSchema = Schema.Struct({ label: PlainLine(60) });

const DelegateChoicesSchema = Schema.Struct({
  question: PlainLine(200),
  options: Schema.Array(DelegateChoiceOptionSchema).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(4),
  ),
});

export interface DelegateChoiceOption {
  readonly label: string;
}

export interface DelegateChoices {
  readonly question: string;
  readonly options: ReadonlyArray<DelegateChoiceOption>;
}

const decodeChoices = Schema.decodeUnknownOption(DelegateChoicesSchema);

/** A validated choice offer, or null for anything malformed, oversized or carrying markup. */
export function validateDelegateChoices(value: unknown): DelegateChoices | null {
  return Option.match(decodeChoices(value), {
    onNone: () => null,
    onSome: (choices) => ({
      question: choices.question,
      options: choices.options.map((option) => ({ label: option.label })),
    }),
  });
}

/** The first choices block that closes: where it is and what it holds. Read line by line. */
function choicesBlock(text: string) {
  let start = -1;
  let from = 0;
  for (let at = 0; at <= text.length;) {
    const newline = text.indexOf("\n", at);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(at, end).trim();
    if (start === -1) {
      if (line.startsWith("```") && line.slice(3).trim() === DELEGATE_CHOICES_FENCE) {
        start = at;
        from = end + 1;
      }
    } else if (line === "```") {
      return { start, end, json: text.slice(from, Math.max(from, at - 1)) };
    }
    at = end + 1;
  }
  return null;
}

/** The first `vzn-choices` block in a result, and the result without it. */
export function extractDelegateChoices(body: string): {
  readonly choices: DelegateChoices | null;
  readonly text: string;
} {
  const match = choicesBlock(body);
  if (match === null) return { choices: null, text: body };
  let parsed: unknown;
  try {
    parsed = JSON.parse(match.json);
  } catch {
    return { choices: null, text: body };
  }
  const choices = validateDelegateChoices(parsed);
  if (choices === null) return { choices: null, text: body };
  const text = `${body.slice(0, match.start)}${body.slice(match.end)}`
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { choices, text };
}

export interface DelegateResult {
  readonly taskId: string;
  /** The task title as delegated, `[Agent] …` prefix included. */
  readonly title: string | null;
  /** The crew member named by the title's `[Agent]` prefix. */
  readonly agentName: string | null;
  /** The title without its `[Agent]` prefix. */
  readonly taskTitle: string | null;
  readonly childThreadId: string | null;
  /** Null when the task was no longer loaded and the message only says it ended. */
  readonly status: DelegateResultStatus | null;
  /** The child's full final reply, without its choices block; null when it was too long to inline. */
  readonly body: string | null;
  /** Up to three lines that lead the card. */
  readonly summary: ReadonlyArray<string>;
  /** True when the full result says more than the summary. */
  readonly hasMore: boolean;
  readonly prUrl: string | null;
  readonly headSha: string | null;
  readonly choices: DelegateChoices | null;
}

const HEADER =
  /^Delegated task (\S+)(?: \((.*)\))?(?: in child thread (\S+))?(?: \[(\w+)\]| reached a terminal state)(:|\. Use task_status with taskId \S+ to read the result\.)$/gm;

const isStatus = (value: string | undefined): value is DelegateResultStatus =>
  STATUSES.some((status) => status === value);

/** Leading lines worth showing: prose, not fences, tables, rules or bare headings. */
export function summaryLines(text: string, count = DELEGATE_SUMMARY_LINES): ReadonlyArray<string> {
  const lines: string[] = [];
  let inFence = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line === "" || line.startsWith("|") || /^[-*_=]{3,}$/.test(line)) continue;
    const cleaned = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/\*\*(.{1,400}?)\*\*/g, "$1")
      .trim();
    if (cleaned === "") continue;
    lines.push(
      cleaned.length > SUMMARY_LINE_MAX_CHARS
        ? `${cleaned.slice(0, SUMMARY_LINE_MAX_CHARS - 1).trimEnd()}…`
        : cleaned,
    );
    if (lines.length === count) break;
  }
  return lines;
}

const meaningfulLineCount = (text: string) =>
  text.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.trim().startsWith("```")).length;

const lastMatch = (pattern: RegExp, text: string): string | null => {
  let found: string | null = null;
  for (const match of text.matchAll(pattern)) found = match[1] ?? null;
  return found;
};

/** A delegated task as the parent thread's projection records it; trusted, unlike result text. */
export interface DelegatedTaskRecord {
  readonly id: string;
  readonly title: string | null;
  readonly childThreadId: string | null;
  readonly status: string;
}

function resultFromBlock(
  header: RegExpExecArray,
  rawBody: string | null,
  task: DelegatedTaskRecord | undefined,
): DelegateResult {
  const [, taskId = "", headerTitle, headerChildThreadId, headerStatus, ending] = header;
  const inlined = ending === ":" && rawBody !== null;
  const { choices, text: reply } = inlined
    ? extractDelegateChoices(rawBody.trim())
    : { choices: null, text: "" };
  // A child's own cards read as plain lines here; nothing in them can be tapped.
  const text = leadBlocksToMarkdown(reply);
  // The report line shows as the card's pull request link instead.
  const shown = parsePullRequestLine(text)?.rest || text;
  const summary = summaryLines(shown);
  const trimmedTitle = (task?.title ?? headerTitle)?.trim() || null;
  const agentName = trimmedTitle ? (/^\[([^\]]+)\]/.exec(trimmedTitle)?.[1]?.trim() ?? null) : null;
  const status = task !== undefined && isStatus(task.status) ? task.status : headerStatus;
  return {
    taskId,
    title: trimmedTitle,
    agentName: agentName || null,
    taskTitle: trimmedTitle?.replace(/^\[[^\]]+\]\s*/, "") || null,
    childThreadId: task?.childThreadId ?? headerChildThreadId ?? null,
    status: isStatus(status) ? status : null,
    body: inlined ? text : null,
    summary,
    // A report line moved into the link keeps its words behind the expander.
    hasMore: inlined && (shown !== text || meaningfulLineCount(shown) > summary.length),
    prUrl: inlined ? lastMatch(/(https?:\/\/[^\s<>()]{1,400}\/pull\/\d{1,20})/g, text) : null,
    headSha: inlined ? lastMatch(/\bhead\s{1,20}`?([0-9a-f]{7,40})\b/gi, text) : null,
    choices,
  };
}

/**
 * One result per task id the server recorded on the message, or null when one has no block.
 * Blocks are matched from the last task backwards, so a header pasted into a result stays text in
 * that result: it can never add a card or take another task's block.
 */
export function parseDelegatedCompletion(
  text: string,
  taskIds: ReadonlyArray<string>,
  tasks: ReadonlyArray<DelegatedTaskRecord> = [],
): ReadonlyArray<DelegateResult> | null {
  if (taskIds.length === 0 || !text.startsWith("Delegated task ")) return null;
  const headers = [...text.matchAll(HEADER)].filter(
    (match) => match.index === 0 || text.slice(0, match.index).endsWith("\n\n"),
  );
  const results: DelegateResult[] = [];
  let end = text.length;
  for (let index = taskIds.length - 1; index >= 0; index -= 1) {
    const taskId = taskIds[index];
    // The first block is the message's opening line; a header the child pasted is never it.
    const header =
      index === 0
        ? headers.find((match) => match.index === 0 && match[1] === taskId)
        : headers.findLast((match) => match[1] === taskId && match.index < end && match.index > 0);
    if (header === undefined || header.index >= end) return null;
    const rest = text.slice(header.index + header[0].length, end);
    results.unshift(
      resultFromBlock(
        header as RegExpExecArray,
        rest.startsWith("\n") ? rest : null,
        tasks.find((task) => task.id === taskId),
      ),
    );
    end = header.index;
  }
  return results;
}

/** The message a picked option sends: exactly the question and the label the card shows. */
export function delegateChoiceMessage(
  choices: DelegateChoices,
  option: DelegateChoiceOption,
): string {
  return `${choices.question} ${option.label}`;
}

export interface DelegateCardView {
  /** The card has more to show behind "Show full result". */
  readonly expandable: boolean;
  /** No text came inline, so the card points to the child thread instead. */
  readonly resultInThread: boolean;
  readonly prNumber: string | null;
  readonly shortSha: string | null;
}

/** What a result's card shows beyond its summary lines. */
export function delegateCardView(result: DelegateResult): DelegateCardView {
  return {
    expandable: result.body !== null && result.hasMore,
    resultInThread: result.body === null && result.summary.length === 0,
    prNumber: result.prUrl === null ? null : (/\/pull\/(\d+)/.exec(result.prUrl)?.[1] ?? null),
    shortSha: result.headSha?.slice(0, 7) ?? null,
  };
}
