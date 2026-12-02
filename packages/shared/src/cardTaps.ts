/**
 * A tap on a card's button. The agent gets it as an ordinary user message, so it queues and runs
 * like one; its message id says which card and option it was, and every client hides the message
 * and shows the choice on the card instead.
 */

export const CARD_TAP_MESSAGE_ID_PREFIX = "card-choice:";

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

export const isCardTapMessageId = (messageId: string): boolean =>
  messageId.startsWith(CARD_TAP_MESSAGE_ID_PREFIX);

export function parseCardTapMessageId(messageId: string): CardTap | null {
  const match = isCardTapMessageId(messageId) ? TAP_ID.exec(messageId) : null;
  return match === null
    ? null
    : { cardIndex: Number(match[1]), optionIndex: Number(match[2]), sourceId: match[3]! };
}

interface TapRun {
  readonly id: string;
  readonly userMessageId: string;
  readonly status: string;
  readonly startedAt: unknown;
}

/** Whether a tap's run was undone or removed from the queue, so its card can be tapped again. */
const tapWasUndone = (run: TapRun): boolean =>
  run.status === "rolled_back" || (run.status === "cancelled" && run.startedAt === null);

export interface CardTapThread {
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly runId?: string | null;
  }>;
  readonly runs: ReadonlyArray<TapRun>;
  /** Carries taps a forked or older part of the thread holds only as shown items. */
  readonly visibleTurnItems?: ReadonlyArray<{
    readonly item: { readonly type: string; readonly messageId?: unknown };
  }>;
}

/** The taps that count in a thread, oldest first. */
export function cardTaps(thread: CardTapThread): ReadonlyArray<CardTap> {
  const ids = new Set<string>();
  for (const { item } of thread.visibleTurnItems ?? []) {
    if (
      item.type === "user_message" &&
      typeof item.messageId === "string" &&
      isCardTapMessageId(item.messageId)
    ) {
      ids.add(item.messageId);
    }
  }
  for (const { id, role } of thread.messages) {
    if (role === "user" && isCardTapMessageId(id)) ids.add(id);
  }
  if (ids.size === 0) return [];
  for (const run of thread.runs) {
    if (tapWasUndone(run)) ids.delete(run.userMessageId);
  }
  // A tap that joined a running turn is undone with that turn.
  const rolledBack = new Set(
    thread.runs.flatMap((run) => (run.status === "rolled_back" ? [run.id] : [])),
  );
  for (const { id, runId } of thread.messages) {
    if (typeof runId === "string" && rolledBack.has(runId)) ids.delete(id);
  }
  return [...ids].flatMap((id) => parseCardTapMessageId(id) ?? []);
}

/** The option chosen on one card, or null while it is still open. */
export function cardTapChoice(
  thread: CardTapThread,
  sourceId: string,
  cardIndex: number,
): number | null {
  return (
    cardTaps(thread).find((tap) => tap.sourceId === sourceId && tap.cardIndex === cardIndex)
      ?.optionIndex ?? null
  );
}

/** What the agent reads: the answer, the question it belongs to, and that it was only a tap. */
export function cardTapText(input: {
  readonly choice: string;
  readonly card: string;
  readonly threadId?: string | undefined;
}): string {
  const about = input.threadId === undefined ? "" : ` (thread ${input.threadId})`;
  return `I tapped "${input.choice}" on your card "${input.card}"${about}. It was a button tap and the card already shows it, so don't acknowledge it: act on it.`;
}
