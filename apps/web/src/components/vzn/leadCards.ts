import { leadBlocksToMarkdown, unreadableUpdateMarkdown } from "@t3tools/shared/leadBlocks";
import { decodeLeadCard, type LeadCard } from "@t3tools/shared/leadCards";

import { extractStatusBlock } from "./statusList";

/** Matches `LEAD_CARD_FENCE` in the server's lead instructions. */
const CARD_FENCE = "vzn-card";
const MAX_CARDS = 6;

const CARD_BLOCKS = new RegExp(
  "^[ \\t]*```[ \\t]*" + CARD_FENCE + "[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n[ \\t]*```[ \\t]*$",
  "gm",
);

/** Every valid `vzn-card` block in a reply, in order, and the reply without them. */
export function extractLeadCards(text: string): {
  readonly cards: ReadonlyArray<LeadCard>;
  readonly text: string;
} {
  const cards: LeadCard[] = [];
  const rest = text.replace(CARD_BLOCKS, (block, body: string) => {
    if (cards.length >= MAX_CARDS) return unreadableUpdateMarkdown(body) ?? block;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return unreadableUpdateMarkdown(body) ?? block;
    }
    const card = decodeLeadCard(parsed);
    if (card === null) return unreadableUpdateMarkdown(body) ?? block;
    cards.push(card);
    return "";
  });
  return cards.length === 0
    ? { cards, text: rest }
    : { cards, text: rest.replace(/\n{3,}/g, "\n\n").trim() };
}

/**
 * What the copy button gives for a reply whose blocks were drawn: readable lines for each block
 * shown as a card, and every other block as it was written.
 */
export function leadReplyForCopy(text: string): string {
  const { status, text: withoutStatus } = extractStatusBlock(text);
  let statusLeft = status === null ? 0 : 1;
  let cardsLeft = extractLeadCards(withoutStatus).cards.length;
  return leadBlocksToMarkdown(text, (block) => {
    if (/^[ \t]*```[ \t]*vzn-status/.test(block)) return statusLeft-- > 0;
    if (cardsLeft === 0 || extractLeadCards(block).cards.length === 0) return false;
    cardsLeft -= 1;
    return true;
  });
}

/** "owner/repo#57" for a pull request link, so the card always says which repository it means. */
export function pullRequestLabel(url: string): string | null {
  const match = /^https:\/\/[^/]+\/(.+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : `${match[1]}#${match[2]}`;
}

/**
 * Merge and Review act on a pull request only when the card's thread has it linked and open; a
 * URL the lead merely wrote, from any host or repository, gets no buttons.
 */
export function pullRequestActionable(linkedState: string | null): boolean {
  return linkedState === "open";
}

/** A before and after pair, in that order, or null when the images are not exactly that. */
export function beforeAfterPair<T extends { readonly label: string }>(
  items: ReadonlyArray<T>,
): readonly [T, T] | null {
  if (items.length !== 2) return null;
  const labelled = (label: string) => items.find((item) => item.label.toLowerCase() === label);
  const before = labelled("before");
  const after = labelled("after");
  return before === undefined || after === undefined ? null : [before, after];
}

/** The message a Done card's Merge or Review button sends to the lead. */
export function pullRequestAction(action: "merge" | "review", url: string): string {
  return `${action === "merge" ? "Merge" : "Review"} ${url}`;
}

/** Where a report opens: the artifact viewer for a page, the files viewer for Markdown. */
export function reportViewer(path: string): "page" | "files" {
  return /\.html?$/i.test(path) ? "page" : "files";
}
