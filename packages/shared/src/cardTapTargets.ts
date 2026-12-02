import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

import { actionCardFor } from "./actionCards.ts";
import {
  CARD_REVIEW_OFFSET,
  isCardTapMessageId,
  parseCardTapMessageId,
  PULL_REQUEST_LINE_INDEX,
} from "./cardTaps.ts";
import type { CardTap } from "./cardTaps.ts";
import { parseDelegatedCompletion } from "./delegateResults.ts";
import { extractLeadCards } from "./leadCards.ts";
import { parsePullRequestLine } from "./pullRequestLine.ts";

/**
 * The button a tap on a lead's reply pressed, or null when that reply has no such button. `live`
 * counts the live pull request card too, which offers Review for anything that names one.
 */
function leadCardTapLabel(
  text: string,
  { cardIndex, optionIndex }: CardTap,
  live: boolean,
): string | null {
  const isReview = cardIndex >= CARD_REVIEW_OFFSET;
  const index = cardIndex - (isReview ? CARD_REVIEW_OFFSET : 0);
  const read = extractLeadCards(text);
  const card = read.cards[index];
  if (card?.type === "needs_you") return isReview ? null : (card.options[optionIndex] ?? null);
  if (optionIndex !== 0) return null;
  if (card?.type === "done" && card.pr !== undefined) return isReview ? "Review" : "Merge";
  if (!live || !isReview) return null;
  const named =
    index === PULL_REQUEST_LINE_INDEX
      ? parsePullRequestLine(read.text) !== null
      : // An update without one may belong to its thread's pull request.
        card?.type === "update" || (card?.type === "review" && card.pr !== undefined);
  return named ? "Review" : null;
}

/** The button a tap on an action card pressed. `open` asks whether it can be pressed now. */
function actionTapLabel(
  item: OrchestrationV2TurnItem,
  { cardIndex, optionIndex }: CardTap,
  open: boolean,
): string | null {
  if (cardIndex !== 0 || optionIndex !== 0) return null;
  const card = actionCardFor(item);
  if (card?.kind === "deploy") return open && card.status !== "failed" ? null : "Retry";
  if (card?.kind !== "migration") return null;
  return open && (card.applied || card.status === "running") ? null : "Apply";
}

interface TapTargetThread {
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly delegatedCompletion?: { readonly taskIds: ReadonlyArray<string> } | undefined;
  }>;
  readonly visibleTurnItems: ReadonlyArray<{ readonly item: OrchestrationV2TurnItem }>;
}

/** Whether a tap names a button some card in the thread really offers. */
export function isRealCardTap(tap: CardTap, thread: TapTargetThread): boolean {
  const message = thread.messages.find((candidate) => candidate.id === tap.sourceId);
  if (message?.delegatedCompletion !== undefined) {
    const results = parseDelegatedCompletion(message.text, message.delegatedCompletion.taskIds);
    return results?.[tap.cardIndex]?.choices?.options[tap.optionIndex] !== undefined;
  }
  return thread.visibleTurnItems.some(({ item }) =>
    item.type === "assistant_message"
      ? item.messageId === tap.sourceId && leadCardTapLabel(item.text, tap, true) !== null
      : item.id === tap.sourceId && actionTapLabel(item, tap, true) !== null,
  );
}

interface TapRow {
  readonly visibility: string;
  readonly item: OrchestrationV2TurnItem;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The tap messages a client hides because one of the cards it draws shows the choice. The rest stay
 * ordinary messages. The phone draws only a lead's cards; the web also draws action cards and a
 * delegated result's choices, though not the choices a fork inherited.
 */
export function hiddenCardTapIds(
  rows: ReadonlyArray<TapRow>,
  client: "web" | "phone",
): ReadonlySet<string> {
  const taps = new Map<string, Array<{ readonly id: string; readonly tap: CardTap }>>();
  for (const { item } of rows) {
    if (item.type !== "user_message" || !isCardTapMessageId(item.messageId)) continue;
    const tap = item.createdBy === "user" ? parseCardTapMessageId(item.messageId) : null;
    if (tap === null) continue;
    const ofSource = taps.get(tap.sourceId);
    if (ofSource === undefined) taps.set(tap.sourceId, [{ id: item.messageId, tap }]);
    else ofSource.push({ id: item.messageId, tap });
  }
  if (taps.size === 0) return NONE;
  const hidden = new Set<string>();
  for (const { item, visibility } of rows) {
    const isMessage = item.type === "assistant_message" || item.type === "user_message";
    for (const { id, tap } of taps.get(isMessage ? item.messageId : item.id) ?? []) {
      const shown =
        item.type === "assistant_message"
          ? leadCardTapLabel(item.text, tap, client === "web") !== null
          : client === "web" &&
            (item.type === "user_message"
              ? visibility === "local" &&
                item.text.startsWith("Delegated task ") &&
                item.text.includes("vzn-choices")
              : actionTapLabel(item, tap, false) !== null);
      if (shown) hidden.add(id);
    }
  }
  return hidden;
}
