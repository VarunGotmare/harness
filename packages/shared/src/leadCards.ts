import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { hasHiddenCharacters, isSafeReportPath, isSafeScreenshotPath } from "./leadPaths.ts";
import { unreadableUpdateMarkdown } from "./leadText.ts";

/**
 * Cards a lead writes as `vzn-card` blocks instead of prose: who it handed work to, a thread that
 * finished, a decision that needs the user, a few numbers, a report file to open, an agent's review,
 * a release, screenshots, or an update on a pull request. Anything malformed stays text.
 */

// Plain text only: one line, no angle brackets or hidden characters, so the lead's words never read
// as markup and show in the order they were written.
const PlainLine = (max: number) =>
  Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\r\n<>]*$/),
    Schema.makeFilter((value) => !hasHiddenCharacters(value) || "no hidden characters"),
  );

const PullRequestUrl = PlainLine(400).check(
  Schema.isPattern(/^https:\/\/[^\s/]+\/[^\s]+\/pull\/\d+\/?$/),
);

// An https page on github.com itself, in one of a few shapes; see parseGitHubLink.
const GitHubLink = PlainLine(400).check(
  Schema.makeFilter((value) => parseGitHubLink(value) !== null || "a github.com link"),
);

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

const MAX_DECISION_OPTIONS = 4;

const ExtraOption = PlainLine(240);

const NeedsYouCard = Schema.Struct({
  type: Schema.Literal("needs_you"),
  threadId: Schema.optional(ThreadIdField),
  question: PlainLine(240),
  options: Schema.Array(PlainLine(60)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_DECISION_OPTIONS),
  ),
  /** Options past the button limit, shown as text; see dropInvalidOptionalFields. */
  moreOptions: Schema.optional(Schema.Array(ExtraOption)),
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

const FindingCount = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(999),
);

// A pull request on github.com itself, which the app's link rules already allow.
const GitHubPullLink = PlainLine(400).check(
  Schema.makeFilter(
    (value) => parseGitHubLink(value)?.kind === "pull" || "a github.com pull request",
  ),
);

/** One step of a task or a pull request. `kind` picks an icon; it never stands for a result. */
const UpdateCard = Schema.Struct({
  type: Schema.Literal("update"),
  kind: Schema.Literals(["building", "reviewing", "fix", "checks", "waiting", "blocked"]),
  text: PlainLine(120),
  agent: Schema.optional(PlainLine(60)),
  task: Schema.optional(PlainLine(80)),
  threadId: Schema.optional(ThreadIdField),
  pr: Schema.optional(GitHubPullLink),
});
export type UpdateCard = typeof UpdateCard.Type;

const ReviewedHead = Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,40}$/));

// What an agent concluded. It never stands for a GitHub approval and carries no merge button.
const ReviewCard = Schema.Struct({
  type: Schema.Literal("review"),
  threadId: Schema.optional(ThreadIdField),
  reviewer: PlainLine(60),
  verdict: Schema.Literals(["approve", "changes", "blocked"]),
  summary: PlainLine(240),
  high: Schema.optional(FindingCount),
  medium: Schema.optional(FindingCount),
  low: Schema.optional(FindingCount),
  pr: Schema.optional(GitHubPullLink),
  /** The commit the agent says it read. A claim: it only ever marks a review as out of date. */
  head: Schema.optional(ReviewedHead),
});
export type ReviewCard = typeof ReviewCard.Type;

/** In the order a release card draws them. */
export const RELEASE_STEP_IDS = ["notes", "checks", "draft", "identity", "publish"] as const;
export type ReleaseStepId = (typeof RELEASE_STEP_IDS)[number];

const ReleaseSteps = Schema.Array(
  Schema.Struct({
    id: Schema.Literals(RELEASE_STEP_IDS),
    state: Schema.Literals(["todo", "now", "done", "failed"]),
    note: Schema.optional(PlainLine(40)),
  }),
).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(RELEASE_STEP_IDS.length),
  Schema.makeFilter(
    (steps) => new Set(steps.map((step) => step.id)).size === steps.length || "each step once",
  ),
);

const MAX_RELEASE_CHANGES = 6;
const ReleaseChange = PlainLine(160);

const ReleaseCard = Schema.Struct({
  type: Schema.Literal("release"),
  version: PlainLine(40).check(Schema.isPattern(/^v?\d[A-Za-z0-9.+-]*$/)),
  state: Schema.Literals(["progress", "draft", "published", "failed"]),
  summary: PlainLine(240),
  changes: Schema.optional(
    Schema.Array(ReleaseChange).check(Schema.isMaxLength(MAX_RELEASE_CHANGES)),
  ),
  link: Schema.optional(GitHubLink),
  pr: Schema.optional(GitHubPullLink),
  steps: Schema.optional(ReleaseSteps),
});
export type ReleaseCard = typeof ReleaseCard.Type;

const ScreenshotsCard = Schema.Struct({
  type: Schema.Literal("screenshots"),
  title: Schema.optional(PlainLine(80)),
  /** The thread whose own checkout holds the images; this chat's when absent. */
  threadId: Schema.optional(ThreadIdField),
  items: Schema.Array(
    Schema.Struct({
      label: PlainLine(40),
      path: Schema.String.check(
        Schema.makeFilter((value) => isSafeScreenshotPath(value) || "a relative image path"),
      ),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
});

const LeadCardSchema = Schema.Union([
  HandoffCard,
  DoneCard,
  NeedsYouCard,
  StatCard,
  ReportCard,
  ReviewCard,
  ReleaseCard,
  ScreenshotsCard,
  UpdateCard,
]);
export type LeadCard = typeof LeadCardSchema.Type;

const decodeCard = Schema.decodeUnknownOption(LeadCardSchema);

const isThreadId = Schema.is(ThreadIdField);
const isPullRequestUrl = Schema.is(PullRequestUrl);
const isGitHubLink = Schema.is(GitHubLink);
const isTitle = Schema.is(PlainLine(80));
const isGitHubPullLink = Schema.is(GitHubPullLink);
const isReviewedHead = Schema.is(ReviewedHead);
const isReleaseSteps = Schema.is(ReleaseSteps);
const isAgentName = Schema.is(PlainLine(60));
const isExtraOption = Schema.is(ExtraOption);
const isReleaseChange = Schema.is(ReleaseChange);

/** Each card type's optional fields and the check each must pass to stay on the card. */
const OPTIONAL_FIELDS: Readonly<
  Record<string, Readonly<Record<string, (value: unknown) => boolean>>>
> = {
  done: { threadId: isThreadId, pr: isPullRequestUrl, link: isGitHubLink },
  needs_you: { threadId: isThreadId, link: isGitHubLink },
  stat: { title: isTitle },
  // Not the counts: a card without its findings would look safer than the review was.
  review: { threadId: isThreadId, pr: isGitHubPullLink, head: isReviewedHead },
  release: {
    changes: Array.isArray,
    link: isGitHubLink,
    pr: isGitHubPullLink,
    // All or none: a card missing its failed step would look further along than it is.
    steps: isReleaseSteps,
  },
  update: { agent: isAgentName, task: isTitle, threadId: isThreadId, pr: isGitHubPullLink },
  // Not threadId: without it the card would show another checkout's files under the same names.
  screenshots: { title: isTitle },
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
function dropInvalidOptionalFields(value: unknown): unknown {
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
  if (value.type === "release" && Array.isArray(out.changes)) {
    out.changes = out.changes.filter(isReleaseChange).slice(0, MAX_RELEASE_CHANGES);
  }
  if (value.type === "needs_you") {
    delete out.moreOptions;
    if (Array.isArray(out.options) && out.options.length > MAX_DECISION_OPTIONS) {
      // Only text, so a bad one is left out instead of costing the card its buttons.
      out.moreOptions = out.options
        .slice(MAX_DECISION_OPTIONS)
        .flatMap((option) => (typeof option === "string" ? [option.trim()] : []))
        .filter(isExtraOption);
      out.options = out.options.slice(0, MAX_DECISION_OPTIONS);
    }
  }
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

/** The card in one block's JSON, without its bad optional fields, or null when it is not a card. */
export function decodeLeadCard(value: unknown): LeadCard | null {
  // A finding under another name (`High`, `critical`) would not show, so the review would look safer.
  if (isRecord(value) && value.type === "review") {
    if (Object.keys(value).some((key) => !Object.hasOwn(ReviewCard.fields, key))) return null;
  }
  return Option.getOrNull(decodeCard(dropInvalidOptionalFields(value)));
}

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

export type GitHubLinkKind =
  | "release"
  | "releases"
  | "tree"
  | "tags"
  | "commit"
  | "commits"
  | "run"
  | "pull"
  | "issue"
  | "compare"
  | "repo";

export interface GitHubLinkTarget {
  readonly kind: GitHubLinkKind;
  /** Plain `[A-Za-z0-9._/-]` text for the label, or null when the URL's own text is not. */
  readonly name: string | null;
  readonly repo: string;
}

// GitHub's own top-level pages, never a repository owner.
const RESERVED_OWNERS = new Set([
  "about",
  "account",
  "api",
  "apps",
  "auth",
  "blog",
  "codespaces",
  "collections",
  "contact",
  "copilot",
  "customer-stories",
  "dashboard",
  "discussions",
  "downloads",
  "edu",
  "enterprise",
  "events",
  "explore",
  "features",
  "github-copilot",
  "home",
  "issues",
  "join",
  "login",
  "logout",
  "marketplace",
  "mobile",
  "new",
  "nonprofit",
  "notifications",
  "oauth",
  "open-source",
  "orgs",
  "organizations",
  "packages",
  "pricing",
  "pulls",
  "readme",
  "resources",
  "search",
  "security",
  "sessions",
  "session",
  "settings",
  "shop",
  "signup",
  "site",
  "solutions",
  "sponsors",
  "stars",
  "status",
  "team",
  "teams",
  "topics",
  "trending",
  "users",
  "watching",
]);

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
// A path segment in a ref, tag or range: unreserved characters and %XX escapes only.
const SEGMENT = /^(?:[A-Za-z0-9._~+-]|%[0-9A-Fa-f]{2})+$/;
const LABEL_TEXT = /^[A-Za-z0-9._/-]+$/;

/**
 * A github.com link in one of these shapes, else null: owner/repo, releases, releases/tag/X,
 * tags, tree/X, commit/SHA, commits/X, actions/runs/N, pull/N, issues/N, compare/X. The URL must
 * already be in canonical form (no `.`/`..` segments, encoded or not, no query or fragment, no
 * credentials or port), so what the label says is where the link goes.
 */
function parseGitHubLink(url: string): GitHubLinkTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.href !== url ||
    parsed.protocol !== "https:" ||
    parsed.host !== "github.com" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    url.includes("?") ||
    url.includes("#")
  ) {
    return null;
  }
  const parts = parsed.pathname.slice(1).replace(/\/$/, "").split("/");
  for (const part of parts) {
    if (!SEGMENT.test(part)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (decoded === "." || decoded === ".." || /[/\\\p{C}]/u.test(decoded)) return null;
  }
  const [owner, repoName, kind, ...rest] = parts;
  if (owner === undefined || repoName === undefined) return null;
  if (!OWNER.test(owner) || RESERVED_OWNERS.has(owner.toLowerCase()) || !REPO.test(repoName)) {
    return null;
  }
  const repo = `${owner}/${repoName}`;
  const labelText = (segments: ReadonlyArray<string>) => {
    const text = segments.join("/");
    return LABEL_TEXT.test(text) ? text : null;
  };
  const target = (k: GitHubLinkKind, name: string | null): GitHubLinkTarget => ({
    kind: k,
    name,
    repo,
  });
  const [first, second] = rest;
  switch (kind) {
    case undefined:
      return target("repo", repo);
    case "releases":
      if (rest.length === 0) return target("releases", null);
      return first === "tag" && rest.length > 1
        ? target("release", labelText(rest.slice(1)))
        : null;
    case "tags":
      return rest.length === 0 ? target("tags", null) : null;
    case "tree":
      return rest.length > 0 ? target("tree", labelText(rest)) : null;
    case "commit":
      return rest.length === 1 && first !== undefined && /^[0-9a-f]{7,40}$/i.test(first)
        ? target("commit", first.slice(0, 7))
        : null;
    case "commits":
      return rest.length > 0 ? target("commits", labelText(rest)) : null;
    case "actions":
      return rest.length === 2 &&
        first === "runs" &&
        second !== undefined &&
        /^\d{1,20}$/.test(second)
        ? target("run", second)
        : null;
    case "pull":
      return rest.length === 1 && first !== undefined && /^\d{1,10}$/.test(first)
        ? target("pull", first)
        : null;
    case "issues":
      return rest.length === 1 && first !== undefined && /^\d{1,10}$/.test(first)
        ? target("issue", first)
        : null;
    case "compare":
      return rest.length > 0 ? target("compare", labelText(rest)) : null;
    default:
      return null;
  }
}

/**
 * What a GitHub link points at, for a short name such as "Release v0.5.11", "Commit abc1234" or
 * "Run 4671…". Null for anything not an allowed GitHub link.
 */
export function gitHubLinkTarget(url: string): GitHubLinkTarget | null {
  return isGitHubLink(url) ? parseGitHubLink(url) : null;
}
