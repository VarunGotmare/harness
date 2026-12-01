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

const DelegateChoiceOptionSchema = Schema.Struct({
  label: PlainLine(60),
  reply: Schema.optional(PlainLine(500)),
});

const DelegateChoicesSchema = Schema.Struct({
  question: PlainLine(200),
  options: Schema.Array(DelegateChoiceOptionSchema).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(4),
  ),
});

export interface DelegateChoiceOption {
  readonly label: string;
  /** The text sent back to the parent thread when the option is picked. */
  readonly reply: string;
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
      options: choices.options.map((option) => ({
        label: option.label,
        reply: option.reply ?? option.label,
      })),
    }),
  });
}

const CHOICES_BLOCK = new RegExp(
  "^[ \\t]*```[ \\t]*" +
    DELEGATE_CHOICES_FENCE +
    "[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n[ \\t]*```[ \\t]*$",
  "m",
);

/** The first `vzn-choices` block in a result, and the result without it. */
export function extractDelegateChoices(body: string): {
  readonly choices: DelegateChoices | null;
  readonly text: string;
} {
  const match = CHOICES_BLOCK.exec(body);
  if (match === null) return { choices: null, text: body };
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1] ?? "");
  } catch {
    return { choices: null, text: body };
  }
  const choices = validateDelegateChoices(parsed);
  if (choices === null) return { choices: null, text: body };
  const text = `${body.slice(0, match.index)}${body.slice(match.index + match[0].length)}`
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
      .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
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

function resultFromBlock(header: RegExpExecArray, rawBody: string | null): DelegateResult {
  const [, taskId = "", title, childThreadId, status, ending] = header;
  const inlined = ending === ":" && rawBody !== null;
  const { choices, text } = inlined
    ? extractDelegateChoices(rawBody.trim())
    : { choices: null, text: "" };
  const summary = summaryLines(text);
  const trimmedTitle = title?.trim() || null;
  const agentName = trimmedTitle ? (/^\[([^\]]+)\]/.exec(trimmedTitle)?.[1]?.trim() ?? null) : null;
  return {
    taskId,
    title: trimmedTitle,
    agentName: agentName || null,
    taskTitle: trimmedTitle?.replace(/^\[[^\]]+\]\s*/, "") || null,
    childThreadId: childThreadId ?? null,
    status: isStatus(status) ? status : null,
    body: inlined ? text : null,
    summary,
    hasMore: inlined && meaningfulLineCount(text) > summary.length,
    prUrl: inlined ? lastMatch(/(https?:\/\/[^\s<>()]+\/pull\/\d+)/g, text) : null,
    headSha: inlined ? lastMatch(/\bhead\s+`?([0-9a-f]{7,40})\b/gi, text) : null,
    choices,
  };
}

/** The delegated results a completion message carries, or null when it is not one. */
export function parseDelegatedCompletion(text: string): ReadonlyArray<DelegateResult> | null {
  if (!text.startsWith("Delegated task ")) return null;
  // A header only starts a block at the top or after a blank line, so result text cannot fake one.
  const headers = [...text.matchAll(HEADER)].filter(
    (match) => match.index === 0 || text.slice(0, match.index).endsWith("\n\n"),
  );
  if (headers.length === 0 || headers[0]!.index !== 0) return null;
  return headers.map((header, index) => {
    const start = header.index + header[0].length;
    const next = headers[index + 1];
    const end = next === undefined ? text.length : next.index;
    const rest = text.slice(start, end);
    return resultFromBlock(header as RegExpExecArray, rest.startsWith("\n") ? rest : null);
  });
}

/** The message a picked option sends back to the parent thread. */
export function delegateChoiceReply(result: DelegateResult, option: DelegateChoiceOption): string {
  const about = result.taskTitle ?? result.title ?? result.taskId;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a message to the agent, which reads English
  return `Re: ${about}: ${option.reply}`;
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
