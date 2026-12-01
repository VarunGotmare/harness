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

// An https page on github.com itself (a release, tag, commit or Actions run): no other host, port,
// credentials or scheme, and only plain path characters.
const GITHUB_LINK =
  /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._~%+/-]*)?(?:\?[A-Za-z0-9._~%+=&-]*)?(?:#[A-Za-z0-9._~%+=&:-]*)?$/;
const GitHubLink = PlainLine(400).check(Schema.isPattern(GITHUB_LINK));

const ThreadIdField = PlainLine(200);

const HandoffCard = Schema.Struct({
  type: Schema.Literal("handoff"),
  items: Schema.Array(
    Schema.Struct({
      agent: PlainLine(60),
      task: PlainLine(160),
      threadId: Schema.optional(ThreadIdField),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});

const DoneCard = Schema.Struct({
  type: Schema.Literal("done"),
  threadId: Schema.optional(ThreadIdField),
  result: PlainLine(240),
  pr: Schema.optional(PullRequestUrl),
  link: Schema.optional(GitHubLink),
});

const NeedsYouCard = Schema.Struct({
  type: Schema.Literal("needs_you"),
  threadId: Schema.optional(ThreadIdField),
  question: PlainLine(240),
  options: Schema.Array(PlainLine(60)).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  link: Schema.optional(GitHubLink),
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

const isThreadId = Schema.is(ThreadIdField);
const isPullRequestUrl = Schema.is(PullRequestUrl);
const isGitHubLink = Schema.is(GitHubLink);
const isStatTitle = Schema.is(PlainLine(80));

/** Each card type's optional fields and the check each must pass to stay on the card. */
const OPTIONAL_FIELDS: Readonly<
  Record<string, Readonly<Record<string, (value: unknown) => boolean>>>
> = {
  done: { threadId: isThreadId, pr: isPullRequestUrl, link: isGitHubLink },
  needs_you: { threadId: isThreadId, link: isGitHubLink },
  stat: { title: isStatTitle },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function withoutInvalid(
  value: Record<string, unknown>,
  fields: Readonly<Record<string, (value: unknown) => boolean>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    const check = fields[key];
    if (check === undefined || check(field)) out[key] = field;
  }
  return out;
}

/**
 * Drops optional fields that fail their own check, so one bad `pr` or `threadId` never turns the
 * whole card back into code; a missing or bad required field still does. A GitHub page the lead
 * put in `pr` (a release, say) moves to `link` when that is free.
 */
export function dropInvalidOptionalFields(value: unknown): unknown {
  if (!isRecord(value) || typeof value.type !== "string") return value;
  if (value.type === "handoff") {
    return Array.isArray(value.items)
      ? {
          ...value,
          items: value.items.map((item) =>
            isRecord(item) ? withoutInvalid(item, { threadId: isThreadId }) : item,
          ),
        }
      : value;
  }
  const fields = OPTIONAL_FIELDS[value.type];
  if (fields === undefined) return value;
  const out = withoutInvalid(value, fields);
  if (
    value.type === "done" &&
    out.pr === undefined &&
    out.link === undefined &&
    isGitHubLink(value.pr)
  ) {
    out.link = value.pr;
  }
  return out;
}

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
    return Option.match(decodeCard(dropInvalidOptionalFields(parsed)), {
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

export type GitHubLinkKind =
  | "release"
  | "releases"
  | "tree"
  | "tags"
  | "commit"
  | "run"
  | "pull"
  | "issue"
  | "compare"
  | "repo";

export interface GitHubLinkTarget {
  readonly kind: GitHubLinkKind;
  readonly name: string;
  readonly repo: string;
}

/**
 * What a GitHub link points at, for a short name such as "Release v0.5.11", "Commit abc1234" or
 * "Run 4671…"; any other page is just its repository. Null for anything not a GitHub link.
 */
export function gitHubLinkTarget(url: string): GitHubLinkTarget | null {
  if (!isGitHubLink(url)) return null;
  const path = url.replace(/^https:\/\/github\.com\//, "").replace(/[?#].*$/, "");
  const [owner, repoName, kind, ...rest] = path.split("/").filter((part) => part !== "");
  if (owner === undefined || repoName === undefined) return null;
  const repo = `${owner}/${repoName}`;
  const decode = (part: string) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  };
  const [first, second] = rest;
  const tail = rest.map(decode).join("/");
  const target = (k: GitHubLinkKind, name: string) => ({ kind: k, name, repo });
  if (kind === "releases" && first === "tag" && second !== undefined) {
    return target("release", rest.slice(1).map(decode).join("/"));
  }
  if (kind === "releases") return target("releases", "");
  if (kind === "tree" && tail !== "") return target("tree", tail);
  if (kind === "tags") return target("tags", "");
  if ((kind === "commit" || kind === "commits") && first !== undefined) {
    return target("commit", first.slice(0, 7));
  }
  if (kind === "actions" && first === "runs" && second !== undefined) return target("run", second);
  if (kind === "pull" && first !== undefined) return target("pull", first);
  if (kind === "issues" && first !== undefined) return target("issue", first);
  if (kind === "compare" && tail !== "") return target("compare", tail);
  return target("repo", repo);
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
