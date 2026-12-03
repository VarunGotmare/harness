/**
 * Reads the JSON an agent wrote by hand. Trailing commas and line breaks inside text are repaired;
 * anything that needs guessing (a missing quote or bracket) sets `guessed`, so the caller can show
 * the words without acting on them.
 */
export interface LenientJson {
  readonly value: unknown;
  readonly repaired: boolean;
  readonly guessed: boolean;
  readonly end: number;
}

const MAX_DEPTH = 16;
/** Values read in all; only broken text has more, and reading on would be slow. */
const MAX_VALUES = 20_000;
const OPENERS: Readonly<Record<string, string>> = { '"': '"', "'": "'", "“": "”" };
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

export function parseLenientJson(text: string, start = 0): LenientJson {
  let at = start;
  let repaired = false;
  let guessed = false;
  let values = 0;

  const space = () => {
    while (at < text.length && /[\s,]/.test(text[at] ?? "")) {
      if (text[at] === ",") guessed = true;
      at += 1;
    }
  };
  const blank = () => {
    while (at < text.length && /\s/.test(text[at] ?? "")) at += 1;
  };

  const string = (): string => {
    const opener = text[at] ?? "";
    const closer = OPENERS[opener] ?? '"';
    if (opener !== '"') guessed = true;
    at += 1;
    let out = "";
    for (; at < text.length; at += 1) {
      const char = text[at] ?? "";
      if (char === closer) {
        // A quote that nothing JSON-like follows is part of the text.
        if (/^\s*(?:[,:\]}]|$)/.test(text.slice(at + 1, at + 80))) {
          at += 1;
          return out;
        }
        guessed = true;
        out += char;
      } else if (char === "\\") {
        const next = text[at + 1] ?? "";
        const hex = /^u([0-9a-fA-F]{4})/.exec(text.slice(at + 1, at + 6));
        if (hex) {
          out += String.fromCharCode(Number.parseInt(hex[1] ?? "0", 16));
          at += 5;
        } else {
          if (!/["\\/bfnrt]/.test(next)) guessed = true;
          out += ESCAPES[next] ?? next;
          at += 1;
        }
      } else {
        if (char < " ") repaired = true;
        out += char;
      }
    }
    guessed = true;
    return out;
  };

  const bare = (): unknown => {
    const match = /^[^\s,:[\]{}"]+/.exec(text.slice(at));
    if (match === null) {
      guessed = true;
      at += 1;
      return null;
    }
    at += match[0].length;
    try {
      return JSON.parse(match[0]) as unknown;
    } catch {
      guessed = true;
      return match[0];
    }
  };

  /** Moves past the comma after an entry; a missing one is guessed, a spare one repaired. */
  const separator = (closer: string) => {
    blank();
    if (text[at] === ",") {
      at += 1;
      blank();
      if (text[at] === closer) repaired = true;
    } else if (at < text.length && text[at] !== closer) {
      guessed = true;
    }
    space();
  };

  const value = (depth: number): unknown => {
    blank();
    const char = text[at];
    values += 1;
    if (depth > MAX_DEPTH || values > MAX_VALUES) {
      guessed = true;
      at = text.length;
      return null;
    }
    if (char === "{") {
      at += 1;
      const entries: Array<readonly [string, unknown]> = [];
      space();
      while (at < text.length && text[at] !== "}") {
        const before = at;
        const first = text[at] ?? "";
        const key = OPENERS[first] === undefined ? String(bare()) : string();
        blank();
        if (text[at] === ":") {
          at += 1;
          entries.push([key, value(depth + 1)]);
        } else {
          guessed = true;
          values += 1;
          if (values > MAX_VALUES) {
            at = text.length;
            break;
          }
          entries.push([`text ${entries.length + 1}`, key]);
        }
        separator("}");
        if (at === before) at += 1;
      }
      if (at >= text.length) guessed = true;
      at += 1;
      return Object.fromEntries(entries);
    }
    if (char === "[") {
      at += 1;
      const items: unknown[] = [];
      space();
      while (at < text.length && text[at] !== "]") {
        const before = at;
        items.push(value(depth + 1));
        separator("]");
        if (at === before) at += 1;
      }
      if (at >= text.length) guessed = true;
      at += 1;
      return items;
    }
    if (char === undefined) {
      guessed = true;
      return null;
    }
    return OPENERS[char] === undefined ? bare() : string();
  };

  const result = value(0);
  return { value: result, repaired, guessed, end: Math.min(at, text.length) };
}
