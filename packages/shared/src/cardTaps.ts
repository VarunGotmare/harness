/**
 * A tap on a card's button. The agent gets it as an ordinary user message, so it queues and runs
 * like one; its message id says which card and option it was, and every client hides the message
 * and shows the choice on the card instead.
 */

import { stripHiddenCharacters } from "./leadPaths.ts";

export const CARD_TAP_MESSAGE_ID_PREFIX = "card-choice:";

/** A done card's Review is a choice of its own, so a pull request can be reviewed, then merged. */
export const CARD_REVIEW_OFFSET = 100;

/** Where a reply's `PR <url>, head <sha>, …` line counts among its cards; no reply has this many. */
export const PULL_REQUEST_LINE_INDEX = 99;

export interface CardTap {
  /** The message or work item that holds the card. */
  readonly sourceId: string;
  /** Which of its cards, from 0. */
  readonly cardIndex: number;
  readonly optionIndex: number;
}

const TAP_ID = /^card-choice:(\d{1,3}):(\d{1,3}):[A-Za-z0-9-]+:(.+)$/s;

/** `nonce` (letters, digits, dashes) keeps a retry after an undone tap from reusing an id. */
export function cardTapMessageId(tap: CardTap, nonce: string): string {
  return `${CARD_TAP_MESSAGE_ID_PREFIX}${tap.cardIndex}:${tap.optionIndex}:${nonce}:${tap.sourceId}`;
}

/** Whether this id is a tap's. One that only starts like a tap stays an ordinary message. */
export const isCardTapMessageId = (messageId: string): boolean =>
  messageId.startsWith(CARD_TAP_MESSAGE_ID_PREFIX) && TAP_ID.test(messageId);

export function parseCardTapMessageId(messageId: string): CardTap | null {
  const match = messageId.startsWith(CARD_TAP_MESSAGE_ID_PREFIX) ? TAP_ID.exec(messageId) : null;
  return match === null
    ? null
    : { cardIndex: Number(match[1]), optionIndex: Number(match[2]), sourceId: match[3]! };
}

interface TapRun {
  readonly id: string;
  readonly ordinal?: number;
  readonly userMessageId: string;
  readonly status: string;
  readonly startedAt: unknown;
}

/** Whether a run ended before it began, so its agent never got the message. */
const neverStarted = (run: TapRun): boolean =>
  run.startedAt === null &&
  (run.status === "cancelled" || run.status === "failed" || run.status === "interrupted");

/** Whether a tap's run was undone or never reached the agent, so its card can be tapped again. */
const tapWasUndone = (run: TapRun): boolean => run.status === "rolled_back" || neverStarted(run);

export interface CardTapThread {
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly runId?: string | null;
    readonly text?: string;
  }>;
  readonly runs: ReadonlyArray<TapRun>;
  /** Carries taps a forked or older part of the thread holds only as shown items. */
  readonly visibleTurnItems?: ReadonlyArray<{
    readonly item: {
      readonly type: string;
      readonly messageId?: unknown;
      readonly runId?: string | null;
      readonly text?: unknown;
    };
  }>;
}

export interface SavedCardTap extends CardTap {
  readonly messageId: string;
  /** What the agent got. */
  readonly text: string;
  /** Its run failed after it began and nothing ran since, so it may be sent again. */
  readonly failed: boolean;
}

/** The taps that count in a thread, oldest first. */
export function cardTaps(thread: CardTapThread): ReadonlyArray<SavedCardTap> {
  const taps = new Map<string, { readonly runId: string | null; readonly text: string }>();
  for (const { item } of thread.visibleTurnItems ?? []) {
    if (
      item.type === "user_message" &&
      typeof item.messageId === "string" &&
      isCardTapMessageId(item.messageId)
    ) {
      const text = typeof item.text === "string" ? item.text : "";
      taps.set(item.messageId, { runId: item.runId ?? null, text });
    }
  }
  for (const { id, role, runId, text } of thread.messages) {
    if (role === "user" && isCardTapMessageId(id)) {
      taps.set(id, { runId: runId ?? null, text: text ?? taps.get(id)?.text ?? "" });
    }
  }
  return [...taps].flatMap(([messageId, { runId, text }]) => {
    const tap = parseCardTapMessageId(messageId);
    if (tap === null) return [];
    // A tap that joined a running turn belongs to that turn, not to the queued run it left.
    const run =
      thread.runs.find((candidate) => candidate.id === runId) ??
      thread.runs.find((candidate) => candidate.userMessageId === messageId);
    if (run !== undefined && tapWasUndone(run)) return [];
    const failed =
      run?.status === "failed" &&
      !thread.runs.some(
        (other) => (other.ordinal ?? 0) > (run.ordinal ?? 0) && !neverStarted(other),
      );
    return [{ ...tap, messageId, text, failed }];
  });
}

/** The tap that answered one card, or null while it is still open. */
export function cardTapFor(
  thread: CardTapThread,
  sourceId: string,
  cardIndex: number,
): SavedCardTap | null {
  return (
    cardTaps(thread).find((tap) => tap.sourceId === sourceId && tap.cardIndex === cardIndex) ?? null
  );
}

/** A name from a tool or command as one short line. */
export function shortCardLine(value: string | null, max = 80): string | null {
  if (value === null) return null;
  const line = stripHiddenCharacters(value.replace(/\s+/g, " ")).trim();
  if (line === "") return null;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** What the agent reads: the answer, the question it belongs to, and that it was only a tap. */
export function cardTapText(input: {
  readonly choice: string;
  readonly card: string;
  readonly threadId?: string | undefined;
}): string {
  const about = input.threadId === undefined ? "" : ` (thread ${input.threadId})`;
  return `I tapped ${JSON.stringify(input.choice)} on your card ${JSON.stringify(input.card)}${about}. It was a button tap and the card already shows it, so don't acknowledge it: act on it.`;
}
