/**
 * Finds the fenced blocks in a reply. Read character by character, since a reply can quote any text
 * and a pattern that backtracks on it would freeze the client or the server.
 */

/** How one line starts: the quote and list markers it is under, and the fence it opens or closes. */
export interface FenceLine {
  /** How many `>` it is under. */
  readonly quote: number;
  /** It starts a list item. */
  readonly listed: boolean;
  /** Spaces before its first marker or word. */
  readonly indent: number;
  /** Where its own text starts. */
  readonly start: number;
  /** "`" or "~" for a fence, else "". */
  readonly marker: "`" | "~" | "";
  readonly length: number;
  /** What follows a fence. */
  readonly after: string;
}

const isSpace = (char: string | undefined) => char === " " || char === "\t";
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

export function fenceLine(line: string): FenceLine {
  let at = 0;
  let quote = 0;
  let listed = false;
  while (isSpace(line[at])) at += 1;
  const indent = at;
  for (;;) {
    while (isSpace(line[at])) at += 1;
    const char = line[at];
    if (char === ">") {
      quote += 1;
      at += 1;
      continue;
    }
    let end = at;
    if (char === "-" || char === "*" || char === "+") end = at + 1;
    else if (isDigit(char)) {
      while (end - at < 9 && isDigit(line[end])) end += 1;
      end = line[end] === "." || line[end] === ")" ? end + 1 : at;
    }
    if (end === at || !isSpace(line[end])) break;
    listed = true;
    at = end;
  }
  const char = line[at];
  let end = at;
  if (char === "`" || char === "~") while (line[end] === char) end += 1;
  const length = end - at;
  return length < 3
    ? { quote, listed, indent, start: at, marker: "", length: 0, after: "" }
    : {
        quote,
        listed,
        indent,
        start: at,
        marker: char as "`" | "~",
        length,
        after: line.slice(end),
      };
}

/** A line without the quote markers of the block it is in. */
export function unquoted(line: string, depth: number): string {
  let at = 0;
  for (let left = depth; left > 0; left -= 1) {
    let next = at;
    while (isSpace(line[next])) next += 1;
    if (line[next] !== ">") break;
    at = next + 1;
  }
  return at > 0 && isSpace(line[at]) ? line.slice(at + 1) : line.slice(at);
}

/** A block's text when its closing fence shares the last line of it, else null. */
export function beforeInlineClose(line: string, marker: string): string | null {
  const text = line.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === marker) end -= 1;
  if (text.length - end < 3) return null;
  const body = text.slice(0, end).trimEnd();
  return body.endsWith("}") || body.endsWith("]") ? body : null;
}

/** The lines of a reply, with where each fence closes. */
export class FencedText {
  readonly lines: string[];
  private readonly read: Array<FenceLine | undefined> = [];
  /** By fence kind, the shortest length known not to close before a line. */
  private readonly unclosed = new Map<
    string,
    { readonly length: number; readonly until: number }
  >();

  constructor(text: string) {
    this.lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  }

  line(index: number): FenceLine {
    return (this.read[index] ??= fenceLine(this.lines[index] ?? ""));
  }

  /** Puts `text` in place of the lines before `end`, and returns the line to read next. */
  replaceBefore(end: number, text: string): number {
    const lines = text === "" ? [] : text.split("\n");
    const start = end - lines.length;
    for (const [offset, line] of lines.entries()) {
      this.lines[start + offset] = line;
      this.read[start + offset] = undefined;
    }
    return start;
  }

  /** Where the quote a line is in ends. */
  quoteEnd(index: number, limit: number): number {
    const { quote } = this.line(index);
    if (quote === 0) return limit;
    let end = index + 1;
    while (end < limit && this.line(end).quote >= quote) end += 1;
    return end;
  }

  /** The line before `limit` that closes the fence at `index`; -1 when none does. */
  close(index: number, limit: number): number {
    const { marker, length, quote } = this.line(index);
    const key = `${marker}${quote}`;
    const known = this.unclosed.get(key);
    if (known !== undefined && length >= known.length && limit <= known.until) return -1;
    for (let at = index + 1; at < limit; at += 1) {
      const line = this.line(at);
      if (
        line.marker === marker &&
        line.length >= length &&
        line.quote === quote &&
        !line.listed &&
        line.after.trim() === ""
      ) {
        return at;
      }
    }
    this.unclosed.set(key, { length, until: limit });
    return -1;
  }
}
