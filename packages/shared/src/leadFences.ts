/**
 * Finds the fenced blocks in a reply where the chat's Markdown parser finds them, so text it shows
 * as a quote, a list, HTML or code is never read as the agent's own card. Read in one pass: that
 * parser is slow on odd text, and this also runs on the server. The tests compare the two.
 */

/** How one line starts: the quote markers it is under, and the fence it opens or closes. */
export interface FenceLine {
  /** How many `>` it is under. */
  readonly quote: number;
  /** "`" or "~" for a fence, else "". */
  readonly marker: "`" | "~" | "";
  readonly length: number;
  /** What follows a fence. */
  readonly after: string;
}

const isSpace = (char: string | undefined) => char === " " || char === "\t";
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

/** Reads past a line's quote and list markers. */
function pastMarkers(line: string) {
  let at = 0;
  let quote = 0;
  for (;;) {
    while (isSpace(line[at])) at += 1;
    const char = line[at];
    let end = at;
    if (char === ">") {
      quote += 1;
      end = at + 1;
    } else {
      if (char === "-" || char === "*" || char === "+") end = at + 1;
      else if (isDigit(char)) {
        while (end - at < 9 && isDigit(line[end])) end += 1;
        end = line[end] === "." || line[end] === ")" ? end + 1 : at;
      }
      if (end === at || !isSpace(line[end])) return { start: at, quote };
    }
    at = end;
  }
}

export function fenceLine(line: string): FenceLine {
  const { start, quote } = pastMarkers(line);
  const char = line[start];
  let end = start;
  if (char === "`" || char === "~") while (line[end] === char) end += 1;
  return end - start < 3
    ? { quote, marker: "", length: 0, after: "" }
    : { quote, marker: char as "`" | "~", length: end - start, after: line.slice(end) };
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

/** One fenced code block. Lines count from 0. */
export interface FencedBlock {
  readonly start: number;
  /** Its last line. */
  readonly end: number;
  readonly closed: boolean;
  /** It is the reply's own, not part of a quote, a list or an HTML element. */
  readonly top: boolean;
}

export interface ReplyBlocks {
  readonly lines: ReadonlyArray<string>;
  /** By the line each starts on. */
  readonly fenced: ReadonlyMap<number, FencedBlock>;
  /** By line, the last line of the part of the reply it is in. */
  readonly partEnd: ReadonlyArray<number>;
}

const MAX_DEPTH = 20;

// Elements that go on past the blank line that ends their HTML block.
const HTML_TAG =
  /<!--|<(\/?)(article|aside|blockquote|code|dd|del|details|dialog|div|dl|dt|fieldset|figure|footer|form|header|iframe|kbd|li|main|nav|noscript|object|ol|pre|q|s|samp|script|section|strike|style|summary|svg|table|tbody|td|template|textarea|th|thead|tr|ul|xmp)(?=[\s/>]|$)/gi;

/** Keeps the HTML elements that are open after `html`. */
function readTags(html: string, open: Map<string, number>) {
  HTML_TAG.lastIndex = 0;
  for (let match = HTML_TAG.exec(html); match !== null; match = HTML_TAG.exec(html)) {
    const name = match[2]?.toLowerCase();
    if (name === undefined) {
      const end = html.indexOf("-->", match.index + 2);
      if (end === -1) return;
      HTML_TAG.lastIndex = end;
      continue;
    }
    const left = (open.get(name) ?? 0) + (match[1] === "/" ? -1 : 1);
    if (left > 0) open.set(name, left);
    else open.delete(name);
  }
}

// CommonMark's HTML blocks: how each starts, and what ends it. A blank line ends the last two.
const HTML_BLOCKS: ReadonlyArray<readonly [start: RegExp, end: RegExp | null]> = [
  [/^<(?:script|pre|textarea|style)(?:[\s>]|$)/i, /<\/(?:script|pre|textarea|style)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [
    /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i,
    null,
  ],
];
/** A whole tag on a line of its own also starts one, but not inside a paragraph. */
const LONE_TAG =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/;
const MAX_TAG = 1_000;
/** The row under a table's headings. A table is not a paragraph, but reads like one here. */
const isTableRule = (text: string) => text.includes("-") && /^[\s|:-]+$/.test(text);

type Container =
  | { readonly kind: "quote" }
  /** `empty` while nothing follows its marker. */
  | { readonly kind: "item"; readonly width: number; empty: boolean };

type Leaf =
  | { readonly kind: "none" | "text" | "code" }
  | {
      readonly kind: "fence";
      readonly marker: string;
      readonly length: number;
      readonly at: number;
    }
  | { readonly kind: "html"; readonly end: RegExp | null }
  | { readonly kind: "math"; readonly end: "$" | "\\]"; readonly length: number };

const NONE: Leaf = { kind: "none" };
const isRule = (text: string) => {
  const char = text[0];
  if (char !== "-" && char !== "*" && char !== "_") return false;
  let count = 0;
  for (const each of text) {
    if (each === char) count += 1;
    else if (!isSpace(each)) return false;
  }
  return count >= 3;
};
function runLength(text: string, char: string) {
  let length = 0;
  while (text[length] === char) length += 1;
  return length;
}

/** Reads a line by columns, so tabs count as Markdown counts them. */
class Cursor {
  at = 0;
  private column = 0;
  readonly line: string;

  constructor(line: string) {
    this.line = line;
  }

  /** The indent before the text left. */
  indent(): number {
    let { at, column } = this;
    while (isSpace(this.line[at])) {
      column += this.line[at] === "\t" ? 4 - (column % 4) : 1;
      at += 1;
    }
    return column - this.column;
  }

  blank(): boolean {
    return this.rest() === "";
  }

  /** What follows the indent. */
  rest(): string {
    let at = this.at;
    while (isSpace(this.line[at])) at += 1;
    return this.line.slice(at);
  }

  skip(columns: number) {
    let left = columns;
    while (left > 0 && isSpace(this.line[this.at])) {
      const width = this.line[this.at] === "\t" ? 4 - (this.column % 4) : 1;
      if (width > left) {
        this.column += left;
        return;
      }
      this.column += width;
      this.at += 1;
      left -= width;
    }
  }

  /** Past the indent and `length` characters after it. */
  eat(length: number) {
    this.skip(this.indent());
    this.at += length;
    this.column += length;
  }
}

export function replyBlocks(text: string): ReplyBlocks {
  const lines = text.split(/\r\n|\r|\n/);
  const fenced = new Map<number, FencedBlock>();
  const starts: number[] = [];
  const openTags = new Map<string, number>();
  let containers: Container[] = [];
  let leaf: Leaf = NONE;
  let leafStart = 0;
  /** Nothing from here on is known to be the reply's own. */
  let unsure = false;
  let topFence = false;
  let table = false;
  let listed = false;
  const kindOf: string[] = [];

  const endLeaf = (line: number, closed: boolean) => {
    if (leaf.kind === "fence") {
      fenced.set(leaf.at, { start: leaf.at, end: line, closed, top: topFence });
    }
    leaf = NONE;
  };

  for (const [index, line] of lines.entries()) {
    const cursor = new Cursor(line);
    const blank = line.trim() === "";
    let matched = 0;
    while (matched < containers.length) {
      const container = containers[matched]!;
      if (container.kind === "quote") {
        if (cursor.indent() > 3 || !cursor.rest().startsWith(">")) break;
        cursor.eat(1);
        if (cursor.indent() > 0) cursor.skip(1);
      } else if (cursor.blank()) {
        if (container.empty) break;
      } else {
        if (cursor.indent() < container.width) break;
        cursor.skip(container.width);
        container.empty = false;
      }
      matched += 1;
    }
    const all = matched === containers.length;
    starts[index] = leafStart;

    if (leaf.kind === "fence" || leaf.kind === "html" || leaf.kind === "math") {
      if (all) {
        const rest = cursor.rest();
        if (containers.length === 0 && leaf.kind === "html") readTags(line, openTags);
        if (leaf.kind === "fence") {
          const length = runLength(rest, leaf.marker);
          if (cursor.indent() < 4 && length >= leaf.length && rest.slice(length).trim() === "") {
            endLeaf(index, true);
          }
        } else if (leaf.kind === "html") {
          if (leaf.end === null ? cursor.blank() : leaf.end.test(line)) leaf = NONE;
        } else if (leaf.end === "$") {
          const length = runLength(rest, "$");
          if (length >= leaf.length && rest.slice(length).trim() === "") leaf = NONE;
        } else if (line.includes("\\]")) leaf = NONE;
        continue;
      }
      // Math that a quote or list cuts off is read in more than one way.
      if (leaf.kind === "math") unsure = true;
      endLeaf(index - 1, false);
    }
    leafStart = index;
    starts[index] = index;
    const paragraph = leaf.kind === "text";
    const keep = () => {
      containers = containers.slice(0, matched);
      matched = containers.length;
    };

    if (blank || cursor.blank()) {
      keep();
      if (leaf.kind !== "code" || !all) leaf = NONE;
      continue;
    }

    // The blocks this line starts.
    let lazy = paragraph && !all;
    for (;;) {
      const indent = cursor.indent();
      const rest = cursor.rest();
      const open = (next: Leaf) => {
        keep();
        leaf = next;
      };
      if (rest === "") {
        open(NONE);
        break;
      }
      if (indent >= 4) {
        // A line of a paragraph can be indented any amount.
        if (leaf.kind === "text" && (lazy || matched === containers.length)) break;
        open({ kind: "code" });
        break;
      }
      if (rest.startsWith(">")) {
        keep();
        containers.push({ kind: "quote" });
        matched = containers.length;
        leaf = NONE;
        lazy = false;
        cursor.eat(1);
        if (cursor.indent() > 0) cursor.skip(1);
        if (matched > MAX_DEPTH) break;
        continue;
      }
      const marker = rest[0] ?? "";
      const run = marker === "`" || marker === "~" ? runLength(rest, marker) : 0;
      if (run >= 3 && (marker === "~" || !rest.includes("`", run))) {
        open({ kind: "fence", marker, length: run, at: index });
        // An indented one may be in a list that a lazy line kept open.
        topFence =
          containers.length === 0 && openTags.size === 0 && !unsure && (indent === 0 || !listed);
        break;
      }
      if (marker === "<") {
        const html = HTML_BLOCKS.find(([start]) => start.test(rest));
        if (html === undefined && LONE_TAG.test(rest.slice(0, MAX_TAG))) {
          // After a table, a lazy line or a long tag it is hard to say what this starts.
          if (table || lazy || rest.length > MAX_TAG) unsure = true;
          if (leaf.kind !== "text") {
            open({ kind: "html", end: null });
            if (containers.length === 0) readTags(rest, openTags);
            break;
          }
        }
        if (html !== undefined) {
          const [, end] = html;
          open(
            end !== null && end.test(end.source === "-->" ? rest.slice(2) : rest)
              ? NONE
              : { kind: "html", end },
          );
          if (containers.length === 0) readTags(rest, openTags);
          break;
        }
      }
      if (marker === "$") {
        const length = runLength(rest, "$");
        if (length >= 2 && !rest.includes("$", length)) {
          open({ kind: "math", end: "$", length });
          break;
        }
      }
      if (rest.startsWith("\\[") && !rest.includes("\\]")) {
        open({ kind: "math", end: "\\]", length: 0 });
        break;
      }
      if (leaf.kind === "text" && !lazy && matched === containers.length) {
        const line_ = rest.trimEnd();
        if (
          line_ !== "" &&
          (line_ === "-".repeat(line_.length) || line_ === "=".repeat(line_.length))
        ) {
          if (table) unsure = true;
          leaf = NONE;
          break;
        }
      }
      if (isRule(rest)) {
        open(NONE);
        break;
      }
      const hashes = runLength(rest, "#");
      if (hashes > 0 && hashes < 7 && (rest.length === hashes || isSpace(rest[hashes]))) {
        open(NONE);
        if (containers.length === 0) readTags(rest.replace(/`[^`]*`/g, " "), openTags);
        break;
      }
      let end = 0;
      if (marker === "-" || marker === "*" || marker === "+") end = 1;
      else if (isDigit(marker)) {
        while (end < 9 && isDigit(rest[end])) end += 1;
        end = rest[end] === "." || rest[end] === ")" ? end + 1 : 0;
      }
      const empty = end > 0 && rest.slice(end).trim() === "";
      if (end > 0 && (empty || isSpace(rest[end]))) {
        listed = true;
        // A table is not a paragraph, so it may end here. The parser mixes up a list after indented
        // code, and where an empty item ends.
        if (table || empty || kindOf[index - 1] === "code") unsure = true;
        const one = !isDigit(marker) || Number(rest.slice(0, end - 1)) === 1;
        if (!(leaf.kind === "text" && !lazy && matched === containers.length) || (one && !empty)) {
          keep();
          cursor.eat(end);
          const after = cursor.indent();
          const width = indent + end + (empty || after > 4 ? 1 : after);
          cursor.skip(empty || after > 4 ? 1 : after);
          containers.push({ kind: "item", width, empty });
          matched = containers.length;
          leaf = NONE;
          lazy = false;
          if (matched > MAX_DEPTH) break;
          continue;
        }
      }
      const note = /^\[\^[^\s\]]{1,999}\]:/.exec(rest);
      if (note !== null) {
        keep();
        containers.push({ kind: "item", width: 4, empty: false });
        matched = containers.length;
        leaf = NONE;
        lazy = false;
        cursor.eat(note[0].length);
        cursor.skip(cursor.indent());
        if (matched > MAX_DEPTH) break;
        continue;
      }
      if (!lazy) open({ kind: "text" });
      if (containers.length === 0) readTags(rest.replace(/`[^`]*`/g, " "), openTags);
      break;
    }
    // Past a line that is too deep nothing is the reply's own.
    if (containers.length > MAX_DEPTH) {
      unsure = true;
      containers = [];
    }
    // The lines of one paragraph or indented block are one part.
    if (leaf.kind === "code" || (leaf.kind === "text" && paragraph)) {
      const before = starts[index - 1];
      if (before !== undefined && kindOf[index - 1] === leaf.kind) leafStart = before;
      starts[index] = leafStart;
    }
    table = leaf.kind === "text" && (table || isTableRule(line));
    kindOf[index] = leaf.kind;
  }
  endLeaf(lines.length - 1, false);
  const partEnd: number[] = [];
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    partEnd[index] = starts[index + 1] === starts[index] ? (partEnd[index + 1] ?? index) : index;
  }
  return { lines, fenced, partEnd };
}
