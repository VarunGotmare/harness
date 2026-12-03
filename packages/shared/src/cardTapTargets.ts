import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

import { actionCardFor } from "./actionCards.ts";
import { CARD_REVIEW_OFFSET, isCardTapMessageId, parseCardTapMessageId } from "./cardTaps.ts";
import type { CardTap } from "./cardTaps.ts";
import {
  extractDelegateChoices,
  parseDelegatedCompletion,
  type DelegatedTaskRecord,
} from "./delegateResults.ts";
import { leadReplyCards } from "./leadReader.ts";
import { replyPullRequests } from "./replyPullRequests.ts";
import { sentMessageFromToolItem } from "./toolOutput.ts";

/** The agent's words a client draws lead cards for: a reply, or text sent with `send_to_user`. */
function leadText(item: OrchestrationV2TurnItem): string | undefined {
  if (item.type === "assistant_message") return item.text;
  return item.type === "dynamic_tool" && item.status === "completed"
    ? sentMessageFromToolItem(item)
    : undefined;
}

/** The button a tap on a lead's reply pressed, or null when that reply has no such button. */
function leadCardTapLabel(text: string, { cardIndex, optionIndex }: CardTap): string | null {
  const isReview = cardIndex >= CARD_REVIEW_OFFSET;
  const card = leadReplyCards(text)[cardIndex - (isReview ? CARD_REVIEW_OFFSET : 0)];
  if (card?.type === "needs_you") return isReview ? null : (card.options[optionIndex] ?? null);
  if (card?.type !== "done" || card.pr === undefined || optionIndex !== 0) return null;
  return isReview ? "Review" : "Merge";
}

/** The pull request a tap on the live card's Review names, or null when the reply has no such place. */
function liveReviewTarget(text: string, { cardIndex, optionIndex }: CardTap): string | null {
  if (optionIndex !== 0 || cardIndex < CARD_REVIEW_OFFSET) return null;
  const index = cardIndex - CARD_REVIEW_OFFSET;
  const named = replyPullRequests(text);
  const key = named.find((each) => each.cardIndex === index)?.key;
  // The live card's tap names the reply's last mention of its pull request.
  return key !== undefined && named.findLast((each) => each.key === key)?.cardIndex === index
    ? key
    : null;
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
  readonly subagents?: ReadonlyArray<DelegatedTaskRecord>;
}

/** The delegated result whose offered choice a tap answers, or null for any other card. */
export function delegateTapTarget(
  tap: CardTap,
  thread: TapTargetThread,
): { readonly messageId: string; readonly childThreadId: string | null } | null {
  const message = thread.messages.find((candidate) => candidate.id === tap.sourceId);
  if (message?.delegatedCompletion === undefined) return null;
  const { taskIds } = message.delegatedCompletion;
  const result = parseDelegatedCompletion(message.text, taskIds, thread.subagents)?.[tap.cardIndex];
  return result?.choices?.options[tap.optionIndex] === undefined
    ? null
    : { messageId: message.id, childThreadId: result.childThreadId };
}

/** Whether a later delegated result brought a newer offer, which replaces this message's. */
export function delegateOfferReplaced(
  messageId: string,
  messages: TapTargetThread["messages"],
): boolean {
  const index = messages.findIndex((message) => message.id === messageId);
  return (
    index !== -1 &&
    messages
      .slice(index + 1)
      .some(
        (message) =>
          message.delegatedCompletion !== undefined &&
          extractDelegateChoices(message.text).choices !== null,
      )
  );
}

/** Whether a tap names a button some card in the thread really offers. */
export function isRealCardTap(tap: CardTap, thread: TapTargetThread): boolean {
  const message = thread.messages.find((candidate) => candidate.id === tap.sourceId);
  if (message?.delegatedCompletion !== undefined) return delegateTapTarget(tap, thread) !== null;
  return thread.visibleTurnItems.some(({ item }, index) => {
    if (tapSourceId(item) !== tap.sourceId) return false;
    const text = leadText(item);
    return text === undefined
      ? actionTapLabel(item, tap, true) !== null
      : leadCardTapLabel(text, tap) !== null || isCurrentLiveReview(text, index, tap, thread);
  });
}

/** The live card sits in the newest words about its pull request, so only a tap there is real. */
function isCurrentLiveReview(
  text: string,
  index: number,
  tap: CardTap,
  thread: TapTargetThread,
): boolean {
  const key = liveReviewTarget(text, tap);
  return (
    key !== null &&
    !thread.visibleTurnItems.slice(index + 1).some(({ item }) => {
      const later = leadText(item);
      return later !== undefined && replyPullRequests(later).some((each) => each.key === key);
    })
  );
}

/** The id a tap on one of an item's cards names. */
const tapSourceId = (item: OrchestrationV2TurnItem): string =>
  item.type === "assistant_message" || item.type === "user_message" ? item.messageId : item.id;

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
    const ofItem = taps.get(tapSourceId(item));
    if (ofItem === undefined) continue;
    const text = leadText(item);
    for (const { id, tap } of ofItem) {
      const shown =
        text !== undefined && (client === "web" || item.type === "assistant_message")
          ? leadCardTapLabel(text, tap) !== null ||
            (client === "web" && liveReviewTarget(text, tap) !== null)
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
