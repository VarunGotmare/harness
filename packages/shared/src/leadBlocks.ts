/**
 * A readable stand-in for the `vzn-status` and `vzn-card` blocks a lead writes, for clients that
 * don't draw those cards (mobile today): a title, one line per item and its links, as Markdown.
 * A block that is not valid JSON of a known shape stays as it was.
 */

const LEAD_BLOCK =
  /^[ \t]*```[ \t]*(vzn-status|vzn-card)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm;

const MAX_ITEMS = 30;

type Json = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One plain line: no markup, no newlines, Markdown punctuation escaped. */
function plain(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const line = value
    .replace(/[\r\n]+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
  return line === "" ? null : line.replace(/([\\`*_[\]#|~])/g, "\\$1");
}

const list = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value.slice(0, MAX_ITEMS) : [];

/**
 * A report card's file: a .md or .html path, relative to the project or Space folder or absolute
 * inside it. No `..` segment, no scheme (`file:`, `javascript:`), no `~`, backslash or backtick.
 * Whether an absolute path is inside the folder is checked where the folder is known.
 */
export function isSafeReportPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 400) return false;
  if (value !== value.trim() || /[\\`<>~]/.test(value)) return false;
  if ([...value].some((char) => char.charCodeAt(0) < 0x20)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) || value.startsWith("//")) return false;
  if (value.split("/").some((segment) => segment === "..")) return false;
  return /\.(?:md|html?)$/i.test(value);
}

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

/**
 * A screenshots card's image: a png, jpg, webp or gif path relative to a thread's checkout. No
 * absolute path, `..` segment, scheme, `~`, backslash or backtick. The server checks containment.
 */
export function isSafeScreenshotPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 400) return false;
  if (value !== value.trim() || /[\\`<>~]|^\/|\/\//.test(value)) return false;
  if ([...value].some((char) => char.charCodeAt(0) < 0x20)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  if (value.split("/").some((segment) => segment === "..")) return false;
  return isScreenshotFile(value);
}

/** The image types a screenshots card shows; never SVG, which can carry script. */
export function isScreenshotFile(path: string): boolean {
  return /\.(?:png|jpe?g|webp|gif)$/i.test(path);
}

const GITHUB_PULL = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/;
const GITHUB_RELEASE =
  /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/releases\/tag\/[A-Za-z0-9._+-]+\/?$/;

const REVIEW_VERDICTS: Readonly<Record<string, string>> = {
  approve: "Looks good",
  changes: "Needs changes",
  blocked: "Blocked",
};
const RELEASE_STATES: Readonly<Record<string, string>> = {
  draft: "Draft",
  published: "Published",
  failed: "Failed",
};
const lookup = (table: Readonly<Record<string, string>>, key: unknown) =>
  typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;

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

function cardMarkdown(card: Json): string | null {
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
      return pr ? `✓ ${result} ([${plain(pr[1])}#${pr[2]}](${pr[0]}))` : `✓ ${result}`;
    }
    case "needs_you": {
      const question = plain(card.question);
      if (!question) return null;
      const options = list(card.options).flatMap((option) => plain(option, 60) ?? []);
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
    case "review": {
      const reviewer = plain(card.reviewer, 60);
      const verdict = lookup(REVIEW_VERDICTS, card.verdict);
      const summary = plain(card.summary);
      if (!reviewer || !verdict || !summary) return null;
      const counts = ["high", "medium", "low"].flatMap((level) => {
        const count = card[level];
        return typeof count === "number" && Number.isInteger(count) && count >= 0
          ? [`${count} ${level}`]
          : [];
      });
      const pr = typeof card.pr === "string" ? GITHUB_PULL.exec(card.pr) : null;
      const facts = [...counts, ...(pr ? [`[${plain(pr[1])}#${pr[2]}](${pr[0]})`] : [])].join(
        " · ",
      );
      return [
        `**Agent review by ${reviewer}: ${verdict}**`,
        summary,
        ...(facts ? [facts] : []),
      ].join("\n");
    }
    case "release": {
      const version = plain(card.version, 40);
      const state = lookup(RELEASE_STATES, card.state);
      const summary = plain(card.summary);
      if (!version || !state || !summary) return null;
      const changes = list(card.changes)
        .flatMap((change) => plain(change, 160) ?? [])
        .slice(0, 6);
      const link = typeof card.link === "string" && GITHUB_RELEASE.test(card.link);
      return [
        `**Release ${version}: ${state}**`,
        summary,
        ...changes.map((change) => `- ${change}`),
        ...(link ? ["", `[Open release](${card.link})`] : []),
      ].join("\n");
    }
    case "screenshots": {
      const items = list(card.items).filter(isObject);
      const lines = items.flatMap((item) => {
        const label = plain(item.label, 40);
        return label && isSafeScreenshotPath(item.path) ? [`- ${label}: \`${item.path}\``] : [];
      });
      if (lines.length === 0 || lines.length !== items.length || lines.length > 4) return null;
      return [`**${plain(card.title, 80) ?? "Screenshots"}**`, ...lines].join("\n");
    }
    default:
      return null;
  }
}

/** The reply with each lead block swapped for its readable Markdown. */
export function leadBlocksToMarkdown(text: string): string {
  if (!text.includes("```vzn-")) return text;
  return text.replace(LEAD_BLOCK, (block, fence: string, body: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return block;
    }
    if (!isObject(parsed)) return block;
    return (fence === "vzn-status" ? statusMarkdown(parsed) : cardMarkdown(parsed)) ?? block;
  });
}
