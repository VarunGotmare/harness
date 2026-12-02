/**
 * A readable stand-in for the `vzn-status` and `vzn-card` blocks a lead writes, for clients that
 * don't draw those cards (mobile today): a title, one line per item and its links, as Markdown.
 * A block that is not valid JSON of a known shape stays as it was.
 */

import { CARD_REVIEW_OFFSET } from "./cardTaps.ts";
import { decodeLeadCard, gitHubLinkTarget, RELEASE_STEP_IDS, type LeadCard } from "./leadCards.ts";
import { plain, unreadableUpdateMarkdown } from "./leadText.ts";
import { isSafeReportPath } from "./leadPaths.ts";

const LEAD_BLOCK =
  /^[ \t]*```[ \t]*(vzn-status|vzn-card)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm;

const MAX_ITEMS = 30;

type Json = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const list = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value.slice(0, MAX_ITEMS) : [];

/** A report path relative to `root`, or null when it points outside it. */
export function reportPathWithin(path: string, root: string | null | undefined): string | null {
  if (!isSafeReportPath(path)) return null;
  if (!path.startsWith("/")) {
    const relative = path.replace(/^(?:\.\/)+/, "");
    return relative === "" ? null : relative;
  }
  if (!root) return null;
  const base = root.replace(/\/+$/, "");
  return base !== "" && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null;
}

const REVIEW_VERDICTS = {
  approve: "Looks good",
  changes: "Needs changes",
  blocked: "Blocked",
} as const;
const RELEASE_STATES = {
  progress: "In progress",
  draft: "Draft",
  published: "Published",
  failed: "Failed",
} as const;

const RELEASE_STEP_NAMES = {
  notes: "Notes",
  checks: "Checks",
  draft: "Draft",
  identity: "Identity",
  publish: "Publish",
} as const;
const RELEASE_STEP_STATES = {
  todo: "not yet",
  now: "now",
  done: "done",
  failed: "failed",
} as const;

const PR_URL = /^https:\/\/[^\s/()<>]+\/([^\s()<>]+)\/pull\/(\d+)\/?$/;

const STATUS_HEADINGS: ReadonlyArray<readonly [string, string]> = [
  ["working", "Still working"],
  ["waiting", "Waiting for you"],
  ["parked", "Parked"],
  ["done", "Done"],
];

function statusMarkdown(block: Json): string | null {
  const threads = list(block.threads).filter(isObject);
  if (threads.length === 0) return null;
  const lines = [`**${threads.length === 1 ? "1 thread" : `${threads.length} threads`}**`];
  const summary = plain(block.summary);
  if (summary) lines.push(summary);
  for (const [state, heading] of STATUS_HEADINGS) {
    const rows = threads.filter((thread) => (thread.state ?? "parked") === state);
    if (rows.length === 0) continue;
    lines.push("", `**${heading}**`);
    for (const row of rows) lines.push(`- ${plain(row.note) ?? "A thread"}`);
  }
  return lines.join("\n");
}

const text = (value: string) => plain(value, value.length) ?? "";

function pullRequestLine(url: string | undefined): ReadonlyArray<string> {
  const pr = url === undefined ? null : gitHubLinkTarget(url);
  return pr === null ? [] : ["", `[${text(pr.repo)}#${pr.name}](${url})`];
}

function strictCardMarkdown(value: Json): string | null {
  const card = decodeLeadCard(value);
  switch (card?.type) {
    case "review": {
      const pr = card.pr === undefined ? null : gitHubLinkTarget(card.pr);
      const facts = [
        ...(card.high === undefined ? [] : [`${card.high} high`]),
        ...(card.medium === undefined ? [] : [`${card.medium} medium`]),
        ...(card.low === undefined ? [] : [`${card.low} low`]),
        ...(pr === null ? [] : [`[${text(pr.repo)}#${pr.name}](${card.pr})`]),
      ].join(" · ");
      return [
        "Agent review, not a GitHub approval",
        `**${text(card.reviewer)}: ${REVIEW_VERDICTS[card.verdict]}**`,
        text(card.summary),
        ...(facts === "" ? [] : [facts]),
      ].join("\n");
    }
    case "release": {
      const link = card.link === undefined ? null : gitHubLinkTarget(card.link);
      return [
        "Reported by the agent",
        `**Release ${text(card.version)}: ${RELEASE_STATES[card.state]}**`,
        text(card.summary),
        ...RELEASE_STEP_IDS.flatMap((id) => {
          const step = card.steps?.find((candidate) => candidate.id === id);
          if (step === undefined) return [];
          const note = step.note === undefined ? "" : ` (${text(step.note)})`;
          return [`- ${RELEASE_STEP_NAMES[id]}: ${RELEASE_STEP_STATES[step.state]}${note}`];
        }),
        ...(card.changes ?? []).map((change) => `- ${text(change)}`),
        ...pullRequestLine(card.pr),
        ...(link === null
          ? []
          : ["", `[${link.kind === "release" ? "Open release" : text(link.repo)}](${card.link})`]),
      ].join("\n");
    }
    case "update": {
      const pr = card.pr === undefined ? null : gitHubLinkTarget(card.pr);
      const link = pr === null ? "" : ` ([${text(pr.repo)}#${pr.name}](${card.pr}))`;
      return `${text(card.text)}${link}`;
    }
    case "screenshots":
      return [
        `**${card.title === undefined ? "Screenshots" : text(card.title)}**`,
        ...card.items.map((item) => `- ${text(item.label)}: \`${item.path}\``),
      ].join("\n");
    default:
      return null;
  }
}

/** What was picked on one card: its option, and for a pull request whether a review was asked. */
interface CardChoice {
  readonly card: LeadCard | null;
  readonly option?: number | undefined;
  readonly review?: boolean;
}

function cardMarkdown(card: Json, picked?: CardChoice): string | null {
  switch (card.type) {
    case "handoff": {
      const items = list(card.items)
        .filter(isObject)
        .flatMap((item) => {
          const agent = plain(item.agent, 60);
          const task = plain(item.task, 160);
          return agent && task ? [`- ${agent}: ${task}`] : [];
        });
      return items.length === 0 ? null : ["**Handed off**", ...items].join("\n");
    }
    case "done": {
      const result = plain(card.result);
      if (!result) return null;
      const pr = typeof card.pr === "string" ? PR_URL.exec(card.pr) : null;
      return [
        pr ? `✓ ${result} ([${plain(pr[1])}#${pr[2]}](${pr[0]}))` : `✓ ${result}`,
        ...(picked?.review ? ["✓ You chose: Review"] : []),
        ...(picked?.option === undefined ? [] : ["✓ You chose: Merge"]),
      ].join("\n");
    }
    case "needs_you": {
      const question = plain(card.question);
      if (!question) return null;
      const decoded = picked?.card?.type === "needs_you" ? picked.card : null;
      const options =
        decoded === null
          ? list(card.options).flatMap((option) => plain(option, 60) ?? [])
          : [...decoded.options, ...(decoded.moreOptions ?? [])].flatMap(
              (option) => plain(option) ?? [],
            );
      const chosen = picked?.option === undefined ? undefined : options[picked.option];
      if (chosen !== undefined) return `**Needs you:** ${question}\n✓ You chose: ${chosen}`;
      return [`**Needs you:** ${question}`, ...(options.length ? [options.join(" · ")] : [])].join(
        "\n",
      );
    }
    case "stat": {
      const items = list(card.items)
        .filter(isObject)
        .flatMap((item) => {
          const label = plain(item.label, 40);
          const value = plain(item.value, 24);
          return label && value ? [`${label} **${value}**`] : [];
        });
      if (items.length === 0) return null;
      const title = plain(card.title, 80);
      return `${title ? `**${title}:** ` : ""}${items.join(" · ")}`;
    }
    case "report": {
      const title = plain(card.title, 80);
      const summary = plain(card.summary);
      if (!title || !summary || !isSafeReportPath(card.path)) return null;
      return `**📄 ${title}:** ${summary}\n\`${card.path}\``;
    }
    // These follow the web card's own rules, so a block reads as a card here only when it is
    // one there.
    case "review":
    case "release":
    case "screenshots":
    case "update":
      return strictCardMarkdown(card);
    default:
      return null;
  }
}

/**
 * The reply with each lead block swapped for its readable Markdown. `isCard` limits that to the
 * blocks a client drew, so its copy button leaves the ones it showed as text alone. `choices` has
 * the option picked on each answered card, by the card's place among the reply's valid cards.
 */
export function leadBlocksToMarkdown(
  text: string,
  isCard: (block: string) => boolean = () => true,
  choices?: ReadonlyMap<number, number>,
): string {
  if (!/```[ \t]*vzn-/.test(text)) return text;
  let cardIndex = 0;
  return text.replace(LEAD_BLOCK, (block, fence: string, body: string) => {
    if (!isCard(block)) return block;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return (fence === "vzn-card" ? unreadableUpdateMarkdown(body) : null) ?? block;
    }
    if (!isObject(parsed)) return block;
    if (fence === "vzn-status") return statusMarkdown(parsed) ?? block;
    const card = decodeLeadCard(parsed);
    const index = card === null ? -1 : cardIndex++;
    return (
      cardMarkdown(parsed, {
        card,
        option: choices?.get(index),
        review: choices?.has(index + CARD_REVIEW_OFFSET) === true && card !== null,
      }) ??
      unreadableUpdateMarkdown(body) ??
      block
    );
  });
}

/** The report files a reply's cards open, with their titles. */
export function reportCards(
  text: string,
): ReadonlyArray<{ readonly title: string; readonly path: string }> {
  if (!text.includes("```vzn-card") && !text.includes("``` vzn-card")) return [];
  return [...text.matchAll(LEAD_BLOCK)].flatMap(([, fence, body]) => {
    if (fence !== "vzn-card") return [];
    try {
      const card: unknown = JSON.parse(body ?? "");
      if (!isObject(card) || card.type !== "report" || !isSafeReportPath(card.path)) return [];
      const title = typeof card.title === "string" ? card.title.trim().slice(0, 120) : "";
      return title === "" ? [] : [{ title, path: card.path }];
    } catch {
      return [];
    }
  });
}
