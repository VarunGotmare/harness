import { gitHubLinkTarget } from "./leadCards.ts";
import { hasHiddenCharacters } from "./leadPaths.ts";

/** The report line agents end a reply with: `PR <url>, head <sha>, <what the agent says>`. */
export interface PullRequestLine {
  readonly url: string;
  readonly repo: string;
  readonly number: number;
  /** The commit the agent named: never the current head, never proof of a review. */
  readonly head: string;
  /** The agent's words after the commit, for text only. */
  readonly note: string;
  /** The line as written. */
  readonly line: string;
  /** The message without the line. */
  readonly rest: string;
}

const PR_LINE =
  /^PR (https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/\d+), head ([0-9a-f]{7,40})(?: \([^()]{1,40}\))?, ([^<>]{1,200})$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Whether a code fence is still open after these lines. */
function fenceOpen(lines: ReadonlyArray<string>): boolean {
  let open: string | null = null;
  for (const line of lines) {
    const match = FENCE.exec(line);
    const marks = match?.[1];
    if (marks === undefined) continue;
    const rest = match?.[2] ?? "";
    if (open === null) {
      if (!(marks.startsWith("`") && rest.includes("`"))) open = marks;
    } else if (marks[0] === open[0] && marks.length >= open.length && rest.trim() === "") {
      open = null;
    }
  }
  return open !== null;
}

/** Whether the next line would continue a quote: one opened since the last blank line. */
function inQuote(lines: ReadonlyArray<string>): boolean {
  // The last entry is the empty start of the line itself.
  for (let at = lines.length - 2; at >= 0; at -= 1) {
    const line = lines[at] ?? "";
    if (line.trim() === "") return false;
    if (/^\s*>/.test(line)) return true;
  }
  return false;
}

/** Whether an HTML comment or a raw block such as `<pre>` is still open. */
function inRawHtml(text: string): boolean {
  if (text.lastIndexOf("<!--") > text.lastIndexOf("-->")) return true;
  const lower = text.toLowerCase();
  return ["pre", "script", "style", "textarea"].some(
    (tag) => lower.lastIndexOf(`<${tag}`) > lower.lastIndexOf(`</${tag}`),
  );
}

/**
 * The pull request line at the end of a finished message. Null, and so left as the text it is,
 * unless it is the last non-empty line, matches exactly, names a real github.com pull request, and
 * stands outside code and quotes.
 */
export function parsePullRequestLine(text: string): PullRequestLine | null {
  const trimmed = text.trimEnd();
  const start = trimmed.lastIndexOf("\n") + 1;
  const line = trimmed.slice(start);
  // Cheap: nearly every message ends here.
  if (!line.startsWith("PR https://github.com/")) return null;
  const match = PR_LINE.exec(line);
  if (match === null || hasHiddenCharacters(line)) return null;
  const [, url = "", head = "", tail = ""] = match;
  const target = gitHubLinkTarget(url);
  if (target?.kind !== "pull" || target.name === null) return null;
  const note = tail.trim().replace(/\.$/, "");
  if (note === "") return null;
  const before = trimmed.slice(0, start).split(/\r?\n/);
  if (fenceOpen(before)) return null;
  if (inQuote(before) || inRawHtml(trimmed.slice(0, start))) return null;
  return {
    url,
    repo: target.repo,
    number: Number(target.name),
    head,
    note,
    line,
    rest: trimmed.slice(0, start).trimEnd(),
  };
}

/** One key for a pull request however its link was written. Null for anything but a PR link. */
export function pullRequestKey(url: string): string | null {
  const match = /^https:\/\/([^\s/]+)\/([^\s?#]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : `${match[1]}/${match[2]}#${Number(match[3])}`.toLowerCase();
}
