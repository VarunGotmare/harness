import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isSafeReportPath } from "@t3tools/shared/leadBlocks";

/**
 * Cards a lead writes as `vzn-card` blocks instead of prose: who it handed work to, a thread that
 * finished, a decision that needs the user, a few numbers, or a report file to open. Anything
 * malformed stays text.
 */

/** Matches `LEAD_CARD_FENCE` in the server's lead instructions. */
const CARD_FENCE = "vzn-card";
const MAX_CARDS = 6;

// Plain text only: one line, no angle brackets, so the lead's words never read as markup.
const PlainLine = (max: number) =>
  Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\r\n<>]*$/),
  );

const PullRequestUrl = PlainLine(400).check(
  Schema.isPattern(/^https:\/\/[^\s/]+\/[^\s]+\/pull\/\d+\/?$/),
);

const HandoffCard = Schema.Struct({
  type: Schema.Literal("handoff"),
  items: Schema.Array(
    Schema.Struct({
      agent: PlainLine(60),
      task: PlainLine(160),
      threadId: Schema.optional(PlainLine(200)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});

const DoneCard = Schema.Struct({
  type: Schema.Literal("done"),
  threadId: Schema.optional(PlainLine(200)),
  result: PlainLine(240),
  pr: Schema.optional(PullRequestUrl),
});

const NeedsYouCard = Schema.Struct({
  type: Schema.Literal("needs_you"),
  threadId: Schema.optional(PlainLine(200)),
  question: PlainLine(240),
  options: Schema.Array(PlainLine(60)).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
});

const StatCard = Schema.Struct({
  type: Schema.Literal("stat"),
  title: Schema.optional(PlainLine(80)),
  items: Schema.Array(Schema.Struct({ label: PlainLine(40), value: PlainLine(24) })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(6),
  ),
});

// A .md or .html file in the project or Space folder; see isSafeReportPath.
const ReportPath = Schema.String.check(
  Schema.makeFilter((value) => isSafeReportPath(value) || "a report path inside the project"),
);

const ReportCard = Schema.Struct({
  type: Schema.Literal("report"),
  title: PlainLine(80),
  summary: PlainLine(240),
  path: ReportPath,
});

const LeadCardSchema = Schema.Union([HandoffCard, DoneCard, NeedsYouCard, StatCard, ReportCard]);
export type LeadCard = typeof LeadCardSchema.Type;

const decodeCard = Schema.decodeUnknownOption(LeadCardSchema);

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
    if (cards.length >= MAX_CARDS) return block;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return block;
    }
    return Option.match(decodeCard(parsed), {
      onNone: () => block,
      onSome: (card) => {
        cards.push(card);
        return "";
      },
    });
  });
  return cards.length === 0
    ? { cards, text }
    : { cards, text: rest.replace(/\n{3,}/g, "\n\n").trim() };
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

/** The message a Done card's Merge or Review button sends to the lead. */
export function pullRequestAction(action: "merge" | "review", url: string): string {
  return `${action === "merge" ? "Merge" : "Review"} ${url}`;
}

/** Where a report opens: the artifact viewer for a page, the files viewer for Markdown. */
export function reportViewer(path: string): "page" | "files" {
  return /\.html?$/i.test(path) ? "page" : "files";
}
