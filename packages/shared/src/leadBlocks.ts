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
