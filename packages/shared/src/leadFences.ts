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

/** The elements the chat keeps that can hold a block. Any other tag shows as nothing. */
const ELEMENTS = new Set(
  "a b blockquote code dd del details div dl dt em h1 h2 h3 h4 h5 h6 i ins kbd li math ol picture pre q rp rt ruby s samp section span strike strong sub summary sup svg table tbody td template tfoot th thead tr tt ul var".split(
    " ",
  ),
);
/** Those that end the paragraph they are in, and so go on after it. */
const BLOCK_ELEMENTS = new Set(
  "blockquote dd details div dl dt h1 h2 h3 h4 h5 h6 li ol pre section summary table tbody td tfoot th thead tr ul".split(
    " ",
  ),
);
/** In a paragraph these keep it open, and so what follows is in them. */
const SCOPES = new Set("applet button caption marquee math object select svg template".split(" "));
/** Their text is not HTML, so a tag in it means nothing. */
const RAW_ELEMENTS = new Set(
  "script style textarea title xmp iframe noembed noframes plaintext".split(" "),
);

const isLetter = (char: string | undefined) =>
  char !== undefined && ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z"));
const isWhite = (char: string | undefined) => isSpace(char) || char === "\n";

/** Where the tag that starts at `at` ends; -1 when it does not end. */
function tagEnd(text: string, at: number): number {
  let quote = "";
  for (let index = at + 1; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === ">") return index + 1;
    else if ((char === '"' || char === "'") && text[index - 1] === "=") quote = char;
    else if (char === "<") return -1;
  }
  return -1;
}

/** The inline code and escapes of a paragraph, which hold no tags, as spaces. */
function withoutCode(text: string): string {
  const runs: Array<{ readonly at: number; readonly length: number }> = [];
  for (let at = text.indexOf("`"); at !== -1; at = text.indexOf("`", at)) {
    const length = runLength(text, "`", at);
    runs.push({ at, length });
    at += length;
  }
  const nextSame: number[] = [];
  const seen = new Map<number, number>();
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const { length } = runs[index]!;
    nextSame[index] = seen.get(length) ?? -1;
    seen.set(length, index);
  }
  const kept: string[] = [];
  let from = 0;
  for (let index = 0; index < runs.length; index += 1) {
    const { at, length } = runs[index]!;
    let slashes = 0;
    while (text[at - 1 - slashes] === "\\" && at - 1 - slashes >= from) slashes += 1;
    const close = nextSame[index]!;
    if (slashes % 2 === 1 || close === -1) continue;
    kept.push(text.slice(from, at));
    from = runs[close]!.at + length;
    index = close;
  }
  kept.push(text.slice(from));
  return kept.join(" ");
}

/**
 * Keeps the elements still open after a piece of HTML or a paragraph. Returns false when the piece
 * ends inside a tag or comment, so what follows may be part of that.
 */
function readTags(
  html: string,
  open: string[],
  inline: boolean,
  held: { paragraph: boolean } = { paragraph: false },
): boolean {
  let raw = "";
  // A `<p>` goes on past the blank line that ends its HTML.
  let inParagraph = !inline && held.paragraph;
  /** What ends a comment or the like, when no more of it follows. */
  const missing = new Set<string>();
  let hasBlock = false;
  let hasInline = false;
  for (let at = html.indexOf("<"); at !== -1; at = html.indexOf("<", at)) {
    const closes = html[at + 1] === "/";
    const start = at + (closes ? 2 : 1);
    if (inline) {
      let slashes = 0;
      while (html[at - 1 - slashes] === "\\") slashes += 1;
      if (slashes % 2 === 1) {
        at += 1;
        continue;
      }
    }
    if (!isLetter(html[start])) {
      if (raw === "" && (html[start] === "!" || html[start] === "?" || closes)) {
        const closer = html.startsWith("<!--", at)
          ? "-->"
          : inline && html.startsWith("<![CDATA[", at)
            ? "]]>"
            : html[start] === "?"
              ? "?>"
              : ">";
        if (!inline && html.startsWith("<![CDATA[", at)) return false;
        const end = missing.has(closer) ? -1 : html.indexOf(closer, start);
        if (end === -1) missing.add(closer);
        if (end === -1) {
          if (!inline) return false;
        } else {
          at = end;
          continue;
        }
      }
      at += 1;
      continue;
    }
    let end = start;
    while (isLetter(html[end]) || isDigit(html[end]) || html[end] === "-") end += 1;
    const name = html.slice(start, Math.min(end, start + 20)).toLowerCase();
    const after = html[end];
    if (after !== undefined && !isWhite(after) && after !== ">" && after !== "/") {
      at = end;
      continue;
    }
    if (raw !== "") {
      if (closes && name === raw) raw = "";
      at = end;
      continue;
    }
    const close = tagEnd(html, at);
    if (close === -1) {
      if (!inline) return false;
      at = end;
      continue;
    }
    // In a paragraph, what is not a whole tag is words, and may hold tags.
    if (inline && (close - at > MAX_TAG || !LONE_TAG.test(html.slice(at, close)))) {
      if (close - at > MAX_TAG) return false;
      at = end;
      continue;
    }
    at = close;
    if (RAW_ELEMENTS.has(name)) {
      if (!closes && !inline) raw = name;
      continue;
    }
    if (!closes && ELEMENTS.has(name)) {
      if (BLOCK_ELEMENTS.has(name)) hasBlock = true;
      else hasInline = true;
    }
    if (name === "p") inParagraph = !closes;
    if (!inline && inParagraph && !closes && SCOPES.has(name)) open.push(name);
    if (!(inline ? BLOCK_ELEMENTS.has(name) || SCOPES.has(name) : ELEMENTS.has(name))) continue;
    if (!closes && (name === "svg" || name === "math") && html[close - 2] === "/") continue;
    if (!closes) {
      if (open.length < 200) open.push(name);
      continue;
    }
    const last = open.lastIndexOf(name);
    if (last !== -1) open.length = last;
  }
  if (!inline) held.paragraph = inParagraph;
  // A block ends the paragraph, and an inline element around it goes on after that.
  return raw === "" && !(inline && hasBlock && hasInline);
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

/** A link definition, which is not a paragraph. */
const DEFINITION = /^\[[^\]^][^\]]{0,200}\]:[ \t]{0,20}\S/;
/** What ends a table on the phone. */
const STARTS_BLOCK = /^(?:[>*+-]|\d{1,9}[.)])/;

/** How many cells a table's row has; 0 for a line with no bars. */
function cells(line: string): number {
  const text = line.trim();
  let bars = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === "|") bars += 1;
  }
  if (bars === 0) return 0;
  return bars + 1 - (text.startsWith("|") ? 1 : 0) - (text.endsWith("|") ? 1 : 0);
}

type Container =
  | { readonly kind: "quote" }
  /** `empty` while nothing follows its marker. */
  | { readonly kind: "item"; readonly width: number; empty: boolean; readonly note?: boolean };

type Leaf =
  | { readonly kind: "none" | "text" | "code" }
  | {
      readonly kind: "fence";
      readonly marker: string;
      readonly length: number;
      readonly at: number;
    }
  | { readonly kind: "html"; readonly end: RegExp | null }
  | { readonly kind: "math"; readonly end: "$$" | "\\]" };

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
function runLength(text: string, char: string, from = 0) {
  let end = from;
  while (text[end] === char) end += 1;
  return end - from;
}

const isBlank = (text: string, from: number) => {
  let at = from;
  while (isSpace(text[at])) at += 1;
  return at === text.length;
};
/** A line of one character, which makes the paragraph over it a heading. */
const isUnderline = (text: string, char: string) => {
  const length = runLength(text, char);
  return length > 0 && isBlank(text, length);
};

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
    return this.char() === undefined;
  }

  /** The first character after the indent. */
  char(): string | undefined {
    let at = this.at;
    while (isSpace(this.line[at])) at += 1;
    return this.line[at];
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

/** Reads the blocks of a reply, with display math or without. */
function scan(lines: ReadonlyArray<string>, math: boolean) {
  const fenced = new Map<number, FencedBlock>();
  const starts: number[] = [];
  const openTags: string[] = [];
  const held = { paragraph: false };
  let containers: Container[] = [];
  let leaf: Leaf = NONE;
  let leafStart = 0;
  /** The HTML or paragraph being read, without its markers. */
  let piece: string[] = [];
  /** The table's first line in it. */
  let tableAt = -1;
  let secondRule = false;
  /** Nothing from here on is known to be the reply's own. */
  let lost = lines.some((line) => line.includes("\0") || line.includes("\u{feff}"));
  let topFence = false;
  let table = false;
  /** Until a blank line, the phone shows every line as a row of a table. */
  let rows = false;
  /** Until a blank line, parsers differ on every line. */
  let muddle = false;
  /** The same, until text that follows a blank line and is not indented. */
  let doubt = false;
  let afterBlank = false;
  /** Indented lines straight under a table, until a blank line. */
  let underTable = false;
  /** A list marker with nothing after it, in a paragraph: only the phone starts a list there. */
  let emptyMarker = false;
  /** How many containers the table that `rows` is about is in. */
  let rowsDepth = 0;
  /** The phone has no footnotes, so one under a list is in it: the indent that keeps it there. */
  let noteWidth = Infinity;
  /** It is about a list straight under a link definition. */
  let underDefinition = false;
  /** The fence being read may be in that. */
  let inNote = false;
  const kindOf: string[] = [];
  const last = (text: string) => lines.findLastIndex((line) => line.trimEnd().endsWith(text));
  const lastDollars = math ? last("$$") : -1;
  const lastBracket = math ? last("\\]") : -1;

  const endPiece = (inline: boolean) => {
    if (piece.length === 0) return;
    // A table closes what its cells open.
    if (
      tableAt !== -1 &&
      /<(?:applet|button|caption|marquee|math|select|svg|template)(?=[\s>])/i.test(
        piece.slice(tableAt).join(" "),
      )
    )
      lost = true;
    const text = (tableAt === -1 ? piece : piece.slice(0, tableAt)).join("\n");
    piece = [];
    tableAt = -1;
    secondRule = false;
    // What is in a list or quote ends with it.
    const open = containers.length === 0 ? openTags : [];
    const mine = containers.length === 0 ? held : undefined;
    if (!readTags(inline ? withoutCode(text) : text, open, inline, mine)) lost = true;
  };
  const endLeaf = (line: number, closed: boolean) => {
    if (leaf.kind === "fence") {
      fenced.set(leaf.at, { start: leaf.at, end: line, closed, top: topFence });
    }
    if (leaf.kind === "text" || leaf.kind === "html") endPiece(leaf.kind === "text");
    leaf = NONE;
  };

  for (const [index, line] of lines.entries()) {
    const cursor = new Cursor(line);
    let matched = 0;
    while (matched < containers.length) {
      const container = containers[matched]!;
      if (container.kind === "quote") {
        if (cursor.indent() > 3 || cursor.char() !== ">") break;
        cursor.eat(1);
        if (cursor.indent() > 0) cursor.skip(1);
      } else if (cursor.blank()) {
        if (container.empty) break;
      } else {
        if (cursor.indent() < container.width) break;
        cursor.skip(container.width);
        // The phone may read HTML here as code.
        if (container.empty && cursor.char() === "<") lost = true;
        container.empty = false;
      }
      matched += 1;
    }
    const all = matched === containers.length;
    starts[index] = leafStart;

    if (leaf.kind === "fence" || leaf.kind === "html" || leaf.kind === "math") {
      if (all) {
        const rest = cursor.rest();
        if (leaf.kind === "html") {
          if (rows && (STARTS_BLOCK.test(rest) || fenceLine(rest).marker !== "")) lost = true;
          const ends = leaf.end === null ? cursor.blank() : leaf.end.test(rest);
          piece.push(rest);
          if (ends) {
            endLeaf(index, true);
            if (cursor.blank()) {
              rows = false;
              muddle = false;
              afterBlank = true;
              continue;
            }
          }
        } else if (leaf.kind === "fence") {
          // There it ends where its indent does.
          if (inNote && !cursor.blank() && cursor.indent() < noteWidth) lost = true;
          if (muddle && cursor.blank()) lost = true;
          if (rows && (cursor.blank() || cursor.indent() > 3 || STARTS_BLOCK.test(rest)))
            lost = true;
          const length = runLength(rest, leaf.marker);
          if (cursor.indent() < 4 && length >= leaf.length && isBlank(rest, length)) {
            endLeaf(index, true);
          }
        } else if (rest.trimEnd().endsWith(leaf.end)) leaf = NONE;
        continue;
      }
      // Parsers differ on what a quote or list cuts off.
      lost = true;
      endLeaf(index - 1, false);
    }
    leafStart = index;
    starts[index] = index;
    const paragraph = leaf.kind === "text";
    const keep = () => {
      containers.length = matched;
    };

    if (cursor.blank()) {
      if (leaf.kind === "text") endLeaf(index, false);
      keep();
      if (leaf.kind !== "code" || !all) leaf = NONE;
      table = false;
      rows = false;
      muddle = false;
      emptyMarker = false;
      underTable = false;
      afterBlank = true;
      continue;
    }
    if (matched < rowsDepth) {
      rows = false;
      rowsDepth = 0;
    }
    if (afterBlank && new Cursor(line).indent() < noteWidth) noteWidth = Infinity;
    if (afterBlank && !isSpace(line[0])) {
      doubt = false;
      noteWidth = Infinity;
      underDefinition = false;
    }
    afterBlank = false;
    // A tag here is HTML to the parsers that ended the table.
    const wasMuddle: boolean = muddle;
    if (
      muddle &&
      line.includes("<") &&
      !readTags(line, containers.length === 0 ? openTags : [], false)
    ) {
      lost = true;
    }
    // The blocks this line starts.
    let lazy: boolean = paragraph && !all && !table;
    for (;;) {
      const indent = cursor.indent();
      const rest = cursor.rest();
      if (emptyMarker && indent > 0) lost = true;
      // The phone needs the headings on the first line of a paragraph.
      const inTable = !math && table && all_(matched) && (tableAt < 1 || secondRule);
      const open = (next: Leaf) => {
        table = false;
        if (leaf.kind === "text") endLeaf(index, false);
        keep();
        leaf = next;
      };
      if (rest === "") {
        open(NONE);
        break;
      }
      if (indent >= 4) {
        // A line of a paragraph can be indented any amount.
        if (
          leaf.kind === "text" &&
          (lazy || all_(matched)) &&
          !(table && tableAt !== -1 && !lazy)
        ) {
          piece.push(rest);
          // The phone may start HTML here.
          if (HTML_BLOCKS.some(([start]) => start.test(rest))) lost = true;
        } else {
          rows = false;
          // To the phone this may still be the paragraph, and HTML starts in it.
          underTable ||= table;
          if (underTable && HTML_BLOCKS.some(([start]) => start.test(rest))) lost = true;
          open({ kind: "code" });
        }
        break;
      }
      const marker = rest[0] ?? "";
      const sureTable = table && tableAt !== -1 && all_(matched);
      const definition = piece.length === 1 && DEFINITION.test(piece[0]!.slice(0, 400));
      const inText = leaf.kind === "text" && !lazy && all_(matched) && !sureTable && !definition;
      if (marker === ">") {
        if (cursor.at === 0) rows = false;
        open(NONE);
        containers.push({ kind: "quote" });
        matched = containers.length;
        lazy = false;
        cursor.eat(1);
        if (cursor.indent() > 0) cursor.skip(1);
        if (matched > MAX_DEPTH) break;
        continue;
      }
      const run = marker === "`" || marker === "~" ? runLength(rest, marker) : 0;
      if (run >= 3 && (marker === "~" || !rest.includes("`", run))) {
        open({ kind: "fence", marker, length: run, at: index });
        // Straight under a table the phone shows it as a row.
        if (inTable) {
          rows = true;
          rowsDepth = matched;
        }
        if (doubt && indent > 0) lost = true;
        inNote = indent >= noteWidth;
        topFence =
          containers.length === 0 && openTags.length === 0 && !lost && !rows && !muddle && !inNote;
        break;
      }
      if (marker === "<") {
        const html = HTML_BLOCKS.find(([start]) => start.test(rest));
        const lone = html === undefined && LONE_TAG.test(rest.slice(0, MAX_TAG));
        if (lone && (rest.length > MAX_TAG || emptyMarker)) lost = true;
        // Some parsers end a table here, and some show a row.
        if (lone && table) {
          muddle = true;
          if (!wasMuddle) readTags(rest, containers.length === 0 ? openTags : [], false);
        }
        if ((doubt && (indent > 0 || lone)) || (lone && underDefinition)) lost = true;
        if (html !== undefined && inTable) {
          rows = true;
          if (html[1] !== null && !html[1].test(rest.slice(2))) lost = true;
        }
        if (html !== undefined || (lone && leaf.kind !== "text")) {
          const end = html === undefined ? null : html[1];
          open({ kind: "html", end });
          piece.push(rest);
          if (end?.test(end.source === "-->" ? rest.slice(2) : rest)) endLeaf(index, true);
          break;
        }
      }
      if (marker === "$" && index < lastDollars) {
        const length = runLength(rest, "$");
        if (length >= 2 && !rest.includes("$", length)) {
          open({ kind: "math", end: "$$" });
          break;
        }
      }
      if (index < lastBracket && rest.trimEnd() === "\\[") {
        open({ kind: "math", end: "\\]" });
        break;
      }
      if (inText && (isUnderline(rest, "-") || isUnderline(rest, "="))) {
        // The phone may see a table here, and then a list.
        if (table && isBlank(rest, 1)) emptyMarker = true;
        endLeaf(index, false);
        break;
      }
      if (isRule(rest)) {
        if (cursor.at === 0 && (marker === "*" || marker === "-")) rows = false;
        open(NONE);
        break;
      }
      const hashes = runLength(rest, "#");
      if (hashes > 0 && hashes < 7 && (rest.length === hashes || isSpace(rest[hashes]))) {
        if (inTable) rows = true;
        open({ kind: "text" });
        piece.push(rest);
        endLeaf(index, false);
        break;
      }
      let end = 0;
      if (marker === "-" || marker === "*" || marker === "+") end = 1;
      else if (isDigit(marker)) {
        while (end < 9 && isDigit(rest[end])) end += 1;
        end = rest[end] === "." || rest[end] === ")" ? end + 1 : 0;
      }
      const empty = end > 0 && isBlank(rest, end);
      if (end > 0 && (empty || isSpace(rest[end]))) {
        const one = !isDigit(marker) || Number(rest.slice(0, end - 1)) === 1;
        // On the phone this one is in a list, and may start a block there.
        if (emptyMarker && !/^\s*\p{L}/u.test(rest.slice(end))) lost = true;
        if (
          inText &&
          empty &&
          (marker === "-" || marker === "+" || marker === "*" || rest.length > end)
        )
          emptyMarker = true;
        // Whether a list can start straight under a link definition differs too.
        if (definition && isDigit(marker) && (!one || empty)) {
          underDefinition = true;
          noteWidth = Math.min(noteWidth, indent + end + 1);
          if (empty) doubt = true;
          else if (rest.includes("<") || !/^\s*\p{L}/u.test(rest.slice(end))) lost = true;
        }
        // Only one of the parsers sees a table here, and a paragraph would go on.
        if (sureTable && tableAt > 0 && (!one || empty)) doubt = true;
        if (!inText || (one && !empty)) {
          if (cursor.at === 0) rows = false;
          open(NONE);
          cursor.eat(end);
          const after = cursor.indent();
          const width = indent + end + (empty || after > 4 ? 1 : after);
          cursor.skip(empty || after > 4 ? 1 : after);
          containers.push({ kind: "item", width, empty });
          matched = containers.length;
          lazy = false;
          if (matched > MAX_DEPTH) break;
          continue;
        }
      }
      const note = /^\[\^[^\s\]]{1,999}\]:/.exec(rest);
      if (note !== null) {
        if (inTable) rows = true;
        // So an indented fence under it may be in what came before.
        for (const each of leaf.kind === "text" && tableAt !== 0 ? containers : []) {
          if (each.kind === "item") noteWidth = Math.min(noteWidth, each.width);
        }
        open(NONE);
        containers.push({ kind: "item", width: 4, empty: false, note: true });
        matched = containers.length;
        lazy = false;
        cursor.eat(note[0].length);
        // The phone reads these words as a paragraph, so only plain ones mean the same to both.
        if (matched > 1 || !/^[\p{L}"(]/u.test(cursor.rest())) lost = true;
        // Code to the web, and text to the phone.
        if (cursor.indent() > 4) lost = true;
        cursor.skip(cursor.indent());
        if (matched > MAX_DEPTH) break;
        continue;
      }
      if (leaf.kind !== "text" || (!lazy && !all_(matched))) open({ kind: "text" });
      piece.push(rest);
      if (isTableRule(rest)) {
        if (emptyMarker) lost = true;
        // The phone has no footnotes, so it reads this as a table.
        if (
          lazy &&
          piece.length === 2 &&
          containers.some((each) => each.kind === "item" && each.note)
        )
          rows = true;
        table = !lazy;
        if (piece.length === 2) secondRule = true;
        const heading = piece.at(-2);
        if (
          tableAt === -1 &&
          heading !== undefined &&
          /^[ \t|:-]+$/.test(rest) &&
          cells(heading) === cells(rest)
        ) {
          tableAt = piece.length - 2;
        }
      }
      break;
    }
    // Past a line that is too deep nothing is the reply's own.
    if (containers.length > MAX_DEPTH) {
      lost = true;
      containers = [];
    }
    if ((leaf as Leaf).kind !== "text") table = false;
    // The lines of one paragraph or indented block are one part.
    if (leaf.kind === "code" || (leaf.kind === "text" && paragraph)) {
      const before = starts[index - 1];
      if (before !== undefined && kindOf[index - 1] === leaf.kind) leafStart = before;
      starts[index] = leafStart;
    }
    kindOf[index] = leaf.kind;
  }
  endLeaf(lines.length - 1, false);
  return { fenced, starts };

  function all_(count: number) {
    return count === containers.length;
  }
}

export function replyBlocks(text: string): ReplyBlocks {
  const lines = text.split(/\r\n|\r|\n/);
  const { fenced, starts } = scan(lines, false);
  // Display math is a setting, so a block is the reply's own only with and without it.
  if (text.includes("$$") || text.includes("\\[")) {
    const other = scan(lines, true).fenced;
    for (const [start, block] of fenced) {
      const match = other.get(start);
      if (match?.top !== true || match.end !== block.end)
        fenced.set(start, { ...block, top: false });
    }
  }
  const partEnd: number[] = [];
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    partEnd[index] = starts[index + 1] === starts[index] ? (partEnd[index + 1] ?? index) : index;
  }
  return { lines, fenced, partEnd };
}
