import {
  decodeLeadCard,
  MAX_EXTRA_OPTION,
  LEAD_CARD_FIELDS,
  LEAD_CARD_LIMITS as L,
  type LeadCard,
  type LeadCardType,
} from "./leadCards.ts";
import {
  cardFilePath,
  isSafeReportPath,
  isSafeScreenshotPath,
  stripHiddenCharacters,
} from "./leadPaths.ts";
import { beforeInlineClose, FencedText, fenceLine, unquoted } from "./leadFences.ts";
import { parseLenientJson } from "./lenientJson.ts";

/** The fenced blocks agents write cards and a live status in. */
export const LEAD_CARD_FENCE = "vzn-card";
export const LEAD_STATUS_FENCE = "vzn-status";

export type LeadStatusState = "working" | "waiting" | "parked" | "done";

export interface LeadStatus {
  readonly summary: string | null;
  readonly threads: ReadonlyArray<{
    readonly threadId: string;
    readonly note?: string | undefined;
    readonly state?: LeadStatusState | undefined;
  }>;
}

/** One piece of a reply, in order. `more` holds words that did not fit the card. */
export type LeadPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "card"; readonly card: LeadCard; readonly more: ReadonlyArray<string> }
  | { readonly kind: "status"; readonly status: LeadStatus; readonly more: ReadonlyArray<string> }
  /** A block that is not a card: its readable words, never its code and never an action. */
  | {
      readonly kind: "fallback";
      readonly cardType: LeadCardType | null;
      readonly lines: ReadonlyArray<string>;
    }
  /** A block still being written. */
  | { readonly kind: "pending" };

export interface LeadReply {
  readonly parts: ReadonlyArray<LeadPart>;
  /** What was wrong, for the agent: field names and limits, never the reply's own words. */
  readonly issues: ReadonlyArray<string>;
}

type Json = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const REVIEW_VERDICTS: ReadonlyArray<unknown> = ["approve", "changes", "blocked"];
const STATES: ReadonlyArray<LeadStatusState> = ["working", "waiting", "parked", "done"];
const MAX_LINES = 60;
const MAX_LINE = 2_000;

const isCardType = (value: string): value is LeadCardType => Object.hasOwn(LEAD_CARD_FIELDS, value);

/** One readable line: hidden characters and line breaks out, angle brackets made harmless. */
function line(value: string): string {
  return stripHiddenCharacters(value.replace(/[\t\r\n\u2028\u2029]+/g, " "))
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .trim();
}

/** Text that should have been JSON, without its punctuation. */
function words(value: string): string {
  const text = line(value.replace(/(?:`{3,}|~{3,})[ \t]{0,4}(?:vzn[-_ ]?\w*)?/gi, " "));
  return /[{}]|\[\s*"|"\s*[:,\]]/.test(text)
    ? text
        .replace(/[{}[\]"]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : text;
}

/** Words read out of JSON that had to be guessed, where any bracket or quote may be left over. */
function guessedWords(value: string): string {
  const text = line(value.replace(/[{}[\]"`\\]+/g, " "))
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;]+|[\s,:;]+$/g, "");
  return text !== "null" && /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text) ? text : "";
}

/** A readable line that still holds JSON, such as what is left of a broken string. */
const tidy = (text: string) => (/"\s*:|[{[]\s*["{]|\\"/.test(text) ? words(text) : text);

const isPlain = (value: string) => value !== "" && value.length <= 200 && line(value) === value;

function cut(value: string, max: number): string {
  const kept = value
    .slice(0, max - 1)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  // Stripped again after the cut, which may split an emoji that hides its parts.
  return `${stripHiddenCharacters(kept)}…`;
}

const readableText = (value: unknown): string | null => {
  if (typeof value === "string") return line(value) || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
};

const PLAIN_KEYS = new Set([
  "agent",
  "task",
  "result",
  "question",
  "title",
  "summary",
  "label",
  "value",
  "note",
  "version",
  "reviewer",
  "verdict",
  "state",
  "path",
  "text",
  "options",
  "items",
  "changes",
  "threads",
  "message",
  "name",
  "description",
]);

/** Every readable word of a value, one line per row, without code, type names or thread ids. */
function readableLines(value: unknown, guessed = false): ReadonlyArray<string> {
  const lines: string[] = [];
  const readable = (entry: unknown): string | null => {
    const text = readableText(entry);
    return guessed && text !== null ? guessedWords(text) || null : text;
  };
  const row = (entry: unknown): string | null => {
    if (!isObject(entry)) {
      return Array.isArray(entry) ? entry.map(row).filter(Boolean).join(" · ") : readable(entry);
    }
    const words = fields(entry).flatMap(([key, field]) => {
      const text = isObject(field) || Array.isArray(field) ? row(field) : readable(field);
      return text === null || text === ""
        ? []
        : [labelled(guessed ? guessedWords(key) : key, text)];
    });
    return words.length === 0 ? null : words.join(" · ");
  };
  const add = (text: string | null) => {
    if (text !== null && text !== "") lines.push(tidy(text).slice(0, MAX_LINE));
  };
  if (Array.isArray(value)) for (const entry of value) add(row(entry));
  else if (isObject(value)) {
    for (const [key, field] of fields(value)) {
      if (Array.isArray(field)) for (const entry of field) add(row(entry));
      else {
        const text = isObject(field) ? row(field) : readable(field);
        if (text !== null && text !== "") add(labelled(guessed ? guessedWords(key) : key, text));
      }
    }
  } else add(readable(value));
  return lines.slice(0, MAX_LINES);
}

const HEADINGS = ["title", "question", "ask", "result", "version", "name"];
/** A value's readable fields, with the one that names it first. */
const fields = (value: Json) => {
  const entries = Object.entries(value).filter(([key]) => key !== "type" && key !== "threadId");
  const heading = HEADINGS.find((key) => Object.hasOwn(value, key));
  return heading === undefined
    ? entries
    : [
        ...entries.filter(([key]) => key === heading),
        ...entries.filter(([key]) => key !== heading),
      ];
};

function labelled(key: string, text: string): string {
  const name = line(key).slice(0, 40);
  return name === "" || PLAIN_KEYS.has(name) || /^text \d+$/.test(name)
    ? text
    : `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${text}`;
}

/** Collects what a repair changed: words that no longer show, and what to tell the agent. */
class Repair {
  readonly more: string[] = [];
  readonly issues = new Set<string>();
  readonly type: string;

  constructor(type: string) {
    this.type = type;
  }

  words(): ReadonlyArray<string> {
    return this.more.map((text) => tidy(line(text)).slice(0, MAX_LINE)).filter(Boolean);
  }

  issue(text: string) {
    this.issues.add(`${this.type}: ${text}`);
  }

  /** A field as one line within `max`; what it cuts stays readable in `more`. */
  text(value: unknown, field: string, max: number): unknown {
    const text = readableText(value);
    if (text === null) return value;
    if (text !== value) this.issue(`"${field}" must be one line of plain text`);
    if (text.length <= max) return text;
    this.issue(`"${field}" is over ${max} characters`);
    this.more.push(text);
    return cut(text, max);
  }

  items(value: unknown, field: string, max: number): ReadonlyArray<unknown> | null {
    if (!Array.isArray(value)) return null;
    if (value.length > max) {
      this.issue(`"${field}" takes at most ${max}`);
      for (const extra of value.slice(max)) this.lost(extra);
    }
    return value.slice(0, max);
  }

  /** A file's path, or "" when it cannot be used; the words stay readable. */
  path(value: unknown, usable: (path: string) => boolean, kinds: string): string {
    const path = cardFilePath(value);
    if (path === null) {
      this.issue(`"path" must be a file path inside this chat's folders, without ".."`);
      const text = readableText(value);
      if (text !== null) this.more.push(text.slice(0, MAX_LINE));
      return "";
    }
    if (!usable(path)) this.issue(`"path" must be a ${kinds} file`);
    return path;
  }

  lost(value: unknown) {
    const words = readableLines(isObject(value) ? [value] : value);
    this.more.push(...words);
  }
}

/** Puts a card's values in the shape its type takes; decodeLeadCard still has the last word. */
function repairCard(type: LeadCardType, value: Json, repair: Repair): Json | null {
  const out: Record<string, unknown> = { type };
  for (const [key, field] of Object.entries(value)) {
    if (key === "type") continue;
    if (LEAD_CARD_FIELDS[type].includes(key)) {
      if (field !== null && field !== undefined) out[key] = field;
      continue;
    }
    repair.issue(`unknown field ${/^\w{1,30}$/.test(key) ? `"${key}"` : ""}`.trim());
    repair.lost({ [key]: field });
  }
  const text = (field: string, max: number) => {
    if (out[field] !== undefined) out[field] = repair.text(out[field], field, max);
  };
  const choice = (field: string) => {
    const raw = out[field];
    if (typeof raw === "string") out[field] = raw.trim().toLowerCase();
  };
  /** Keeps the rows that read as a whole row; the others stay as words. */
  const rows = (max: number, row: (item: Json) => Json, required: ReadonlyArray<string>) => {
    const items = repair.items(out.items, "items", max);
    if (items === null) return;
    out.items = items.flatMap((item) => {
      if (isObject(item) && required.every((field) => readableText(item[field]) !== null)) {
        return [row(item)];
      }
      repair.issue(`every item needs ${required.map((field) => `"${field}"`).join(" and ")}`);
      repair.lost(item);
      return [];
    });
  };
  switch (type) {
    case "handoff":
      rows(
        L.handoff.items,
        (item) => ({
          agent: repair.text(item.agent, "agent", L.handoff.agent),
          task: repair.text(item.task, "task", L.handoff.task),
          ...(item.threadId === undefined ? {} : { threadId: item.threadId }),
        }),
        ["agent", "task"],
      );
      break;
    case "done":
      text("result", L.done.result);
      break;
    case "needs_you": {
      text("question", L.needs_you.question);
      const options = out.options;
      if (!Array.isArray(options)) return null;
      if (options.length > L.needs_you.options) {
        repair.issue(`"options" takes at most ${L.needs_you.options}`);
      }
      // An option that cannot be shown as written gets no button; its words stay on the card.
      const usable = (option: unknown): option is string =>
        typeof option === "string" &&
        line(option) === option.trim() &&
        option.trim() !== "" &&
        option.trim().length <= MAX_EXTRA_OPTION;
      const kept = options.filter(usable).map((option) => option.trim());
      out.options = kept;
      if (kept.length < options.length) {
        repair.issue('"options" must be plain one-line texts');
        for (const option of options) if (!usable(option)) repair.lost(option);
      }
      if (options.some((option) => String(option).length > L.needs_you.option)) {
        repair.issue(`an option is over ${L.needs_you.option} characters`);
      }
      break;
    }
    case "stat":
      text("title", L.stat.title);
      rows(
        L.stat.items,
        (item) => ({
          label: repair.text(item.label, "label", L.stat.label),
          value: repair.text(item.value, "value", L.stat.value),
        }),
        ["label", "value"],
      );
      break;
    case "report":
      text("title", L.report.title);
      text("summary", L.report.summary);
      out.path = repair.path(out.path, isSafeReportPath, ".md or .html");
      break;
    case "review":
      text("reviewer", L.review.reviewer);
      choice("verdict");
      text("summary", L.review.summary);
      let unclear = Object.keys(value).some((key) => !LEAD_CARD_FIELDS.review.includes(key));
      for (const key of ["high", "medium", "low"]) {
        if (value[key] === null) {
          repair.issue(`"${key}" must be a whole number`);
          unclear = true;
        }
        const count = out[key];
        if (count === undefined) continue;
        const number = typeof count === "string" && /^\d{1,3}$/.test(count) ? Number(count) : count;
        if (Number.isInteger(number) && Number(number) >= 0 && Number(number) <= 999) {
          out[key] = number;
          continue;
        }
        repair.issue(`"${key}" must be a whole number`);
        repair.lost({ [key]: count });
        delete out[key];
        unclear = true;
      }
      if (out.verdict === undefined || !REVIEW_VERDICTS.includes(out.verdict)) {
        repair.issue(`"verdict" must be ${REVIEW_VERDICTS.join(", ")}`);
        unclear = true;
      }
      // A finding that cannot be counted must not sit under a verdict that looks safer than it was.
      if (unclear && out.verdict !== undefined) {
        const said = readableText(value.verdict);
        if (said !== null) repair.lost({ Verdict: said });
        delete out.verdict;
      }
      break;
    case "release": {
      choice("state");
      if (typeof out.version === "string") out.version = out.version.trim();
      text("summary", L.release.summary);
      const changes = repair.items(out.changes, "changes", L.release.changes);
      if (changes !== null) {
        out.changes = changes.map((change) => repair.text(change, "changes", L.release.change));
      }
      break;
    }
    case "screenshots": {
      const badThread =
        out.threadId !== undefined && !(typeof out.threadId === "string" && isPlain(out.threadId));
      if (badThread) {
        repair.issue('"threadId" is not a thread id');
        delete out.threadId;
      }
      text("title", L.screenshots.title);
      rows(
        L.screenshots.items,
        (item) => {
          // Without its thread a relative path would name another checkout's file.
          const path = repair.path(item.path, isSafeScreenshotPath, "png, jpg, webp or gif");
          const relative = !/^(?:[/~]|[A-Za-z]:)/.test(path);
          const file = badThread && relative ? "" : path;
          if (file === "" && path !== "") repair.more.push(path);
          return {
            label: repair.text(
              readableText(item.label) ?? (path.split("/").at(-1) || "Image"),
              "label",
              L.screenshots.label,
            ),
            path: file,
          };
        },
        [],
      );
      break;
    }
  }
  return out;
}

/** What the decoded card left out of the repaired value, as words and issues. */
function noteDropped(value: Json, card: LeadCard, repair: Repair) {
  const shown: Json = card;
  for (const [key, field] of Object.entries(value)) {
    if (key === "items" && Array.isArray(field)) {
      if (JSON.stringify(field) !== JSON.stringify(shown.items)) {
        repair.issue('"threadId" is not a thread id');
      }
    } else if (key === "changes" && Array.isArray(field)) {
      const kept = Array.isArray(shown.changes) ? shown.changes : [];
      for (const change of field) {
        if (kept.includes(change)) continue;
        repair.issue('"changes" must be a list of plain one-line texts');
        repair.lost(change);
      }
    } else if (shown[key] === undefined) {
      repair.issue(
        key === "pr" || key === "link"
          ? `"${key}" is not an allowed ${key === "pr" ? "pull request" : "github.com"} link`
          : `"${key}" is not valid`,
      );
      if (key !== "threadId" && !Object.values(shown).includes(field))
        repair.lost({ [key]: field });
    }
  }
}

function fallback(
  cardType: LeadCardType | null,
  lines: ReadonlyArray<string>,
  issues: Iterable<string>,
): LeadReply {
  const shown = lines.map(tidy).filter((text) => text !== "");
  return { parts: [{ kind: "fallback", cardType, lines: shown }], issues: [...issues] };
}

function readCard(value: unknown, guessed: boolean): LeadReply {
  if (!isObject(value)) {
    return fallback(null, readableLines(value, guessed), [
      "a card must be one JSON object with a type",
    ]);
  }
  const named = typeof value.type === "string" ? value.type.trim().toLowerCase() : "";
  const type = named.replaceAll("-", "_");
  if (!isCardType(type)) {
    // The type's own name says nothing to a reader; every other word stays.
    const lines = readableLines(value, guessed);
    return fallback(null, lines.length === 0 ? [line(named)] : lines, [
      `unknown card type; use ${Object.keys(LEAD_CARD_FIELDS).join(", ")}`,
    ]);
  }
  const repair = new Repair(type);
  if (guessed)
    return fallback(type, readableLines(value, true), [`${type}: the JSON is not valid`]);
  const candidate = repairCard(type, value, repair);
  const card = candidate === null ? null : decodeLeadCard(candidate);
  if (card === null || candidate === null) {
    if (repair.issues.size === 0) repair.issue("a required field is missing or not valid");
    return fallback(type, readableLines(value), repair.issues);
  }
  noteDropped(candidate, card, repair);
  return {
    parts: [{ kind: "card", card, more: repair.words() }],
    issues: [...repair.issues],
  };
}

function readStatus(value: unknown, guessed: boolean): LeadReply {
  if (!isObject(value) || guessed) {
    return fallback(null, readableLines(value, guessed), ["status: the JSON is not valid"]);
  }
  const repair = new Repair("status");
  const summary = repair.text(value.summary, "summary", L.status.summary);
  const rows = repair.items(value.threads, "threads", L.status.threads) ?? [];
  const threads = rows.flatMap((row) => {
    if (!isObject(row)) {
      repair.lost(row);
      return [];
    }
    const threadId = row.threadId;
    if (typeof threadId !== "string" || !isPlain(threadId)) {
      repair.issue('every thread needs its "threadId"');
      repair.lost(row);
      return [];
    }
    const note = repair.text(row.note, "note", L.status.note);
    const state = STATES.find((name) => name === row.state);
    if (row.state !== undefined && state === undefined) {
      repair.issue(`"state" must be ${STATES.join(", ")}`);
    }
    return [
      { threadId, ...(typeof note === "string" ? { note } : {}), ...(state ? { state } : {}) },
    ];
  });
  if (threads.length === 0) {
    repair.issue('"threads" needs at least one thread');
    return fallback(null, readableLines(value), repair.issues);
  }
  return {
    parts: [
      {
        kind: "status",
        status: { summary: typeof summary === "string" ? summary : null, threads },
        more: repair.words(),
      },
    ],
    issues: [...repair.issues],
  };
}

/** Every value in one block's text: one card, a list of them, or several in a row. */
function readBody(fence: string, body: string): LeadReply {
  const read = fence === LEAD_STATUS_FENCE ? readStatus : readCard;
  const name = fence === LEAD_STATUS_FENCE ? "status" : "card";
  const json = body.search(/[{[]/);
  if (json === -1) {
    const lines = body.split(/\r?\n/).flatMap((text) => words(text) || []);
    return fallback(null, lines.slice(0, MAX_LINES), [`${name}: the block holds no JSON`]);
  }
  const trimmed = body.slice(json).trim();
  const parts: LeadPart[] = [];
  const issues: string[] = [];
  const before = words(body.slice(0, json));
  if (before !== "" && before !== "json") {
    parts.push({ kind: "fallback", cardType: null, lines: [before.slice(0, MAX_LINE)] });
    issues.push(`${name}: put only JSON in the block`);
  }
  let at = 0;
  while (at < trimmed.length && parts.length < MAX_LINES) {
    const rest = trimmed.slice(at);
    if (!/^[{[]/.test(rest)) {
      const extra = words(rest.replace(/^[,;\s\]}]+/, ""));
      if (extra !== "") {
        parts.push({ kind: "fallback", cardType: null, lines: [extra.slice(0, MAX_LINE)] });
        issues.push(`${name}: put only JSON in the block`);
      }
      break;
    }
    const parsed = parseLenientJson(rest);
    const values =
      Array.isArray(parsed.value) && parsed.value.some(isObject) ? parsed.value : [parsed.value];
    if (parsed.repaired)
      issues.push(`${name}: the JSON has a trailing comma or a line break in text`);
    if (values.length > 1) issues.push(`${name}: put one JSON object in each block`);
    for (const value of values) {
      const result = read(value, parsed.guessed);
      parts.push(...result.parts);
      issues.push(...result.issues);
    }
    at += parsed.end + (/^[\s,]*/.exec(rest.slice(parsed.end))?.[0].length ?? 0);
  }
  return { parts, issues };
}

/** A card or status block's name, as a fence's first words; only the first spelling is exact. */
const NAMED =
  /^[{.\s]{0,4}(?:jsonc?[\s:]{1,4}[{.]{0,2})?(vzn[-_ ]?(?:cards?|status(?:es)?))(?![\w-])/i;
const MAX_BLOCKS = 200;

/** The block a fence's words name, or null for any other code. */
function namedBlock(after: string) {
  const info = after.trimStart();
  const match = NAMED.exec(info.slice(0, 40));
  if (match === null) return null;
  const name = match[1] ?? "";
  return {
    exact: match[0] === LEAD_CARD_FENCE || match[0] === LEAD_STATUS_FENCE,
    fence: /status/i.test(name) ? LEAD_STATUS_FENCE : LEAD_CARD_FENCE,
    rest: info.slice(match[0].length).replace(/^}/, ""),
  };
}

/** A whole, valid card an agent wrote in plain JSON; any other JSON is code someone asked for. */
function plainCard(text: string): Json | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || typeof value.type !== "string" || !isCardType(value.type)) return null;
  const known = LEAD_CARD_FIELDS[value.type];
  return Object.keys(value).every((key) => known.includes(key)) && decodeLeadCard(value) !== null
    ? value
    : null;
}

const MAX_PLAIN_CARD = 2_000;

/** The length of the JSON object a text starts with; -1 when it does not end. */
function objectLength(text: string): number {
  let depth = 0;
  let inText = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (inText) {
      if (char === "\\") at += 1;
      else if (char === '"') inText = false;
    } else if (char === '"') inText = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return at + 1;
  }
  return -1;
}

/** Whether streaming text may become a plain card. */
function mayBePlainCard(text: string): boolean {
  const start = text.slice(0, 200).replace(/\s+/g, "");
  if ('{"type":"'.startsWith(start)) return start !== "";
  const type = /^\{"type":"(\w*)("?)/.exec(start);
  return (
    type !== null &&
    Object.keys(LEAD_CARD_FIELDS).some((name) =>
      type[2] === '"' ? name === type[1] : name.startsWith(type[1] ?? ""),
    )
  );
}

/** The length of a block that never closes: its JSON, else its text up to a blank line. */
function unclosedBody(text: string): number {
  const start = /^\s*/.exec(text)?.[0].length ?? 0;
  if (/[{[]/.test(text[start] ?? "")) {
    const parsed = parseLenientJson(text, start);
    if (!parsed.guessed) return parsed.end;
  }
  const blank = text.slice(start).search(/\r?\n[ \t]*\r?\n/);
  return blank === -1 ? text.length : start + blank;
}

/** Whether a reply that streams in ends in the first words of a block. */
function endsInPartialOpen(lastLine: string): boolean {
  const { marker, after } = fenceLine(lastLine);
  const start = after.trim().toLowerCase();
  return (
    marker !== "" &&
    start !== "" &&
    (/^vzn-[a-z]*$/.test(start) || "vzn-".startsWith(start) || /^vzn_[a-z]*$/.test(start))
  );
}

const cache = new Map<string, LeadReply>();
const CACHE_SIZE = 200;

/** A reply as text, cards and fallbacks, in order. `streaming` hides a block still being written. */
export function readLeadReply(
  text: string,
  options: { readonly streaming?: boolean } = {},
): LeadReply {
  if (options.streaming === true) {
    const last = text.lastIndexOf("\n") + 1;
    if (endsInPartialOpen(text.slice(last))) {
      const { parts } = read(text.slice(0, Math.max(0, last - 1)), true);
      return {
        parts: parts.at(-1)?.kind === "pending" ? parts : [...parts, { kind: "pending" }],
        issues: [],
      };
    }
  }
  if (
    !/vzn[-_ ]?(?:card|status)/i.test(text) &&
    !text.includes('"type"') &&
    !(options.streaming === true && text.includes("{"))
  ) {
    return { parts: text === "" ? [] : [{ kind: "text", text }], issues: [] };
  }
  const key = `${options.streaming === true ? "s" : "d"}${text}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const reply = read(text, options.streaming === true);
  // Streaming text changes with every token; only finished replies are read again and again.
  if (options.streaming !== true) {
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value ?? "");
    cache.set(key, reply);
  }
  return reply;
}

function read(text: string, streaming: boolean): LeadReply {
  const parts: LeadPart[] = [];
  const issues: string[] = [];
  let kept: string[] = [];
  let cards = 0;
  let statuses = 0;
  let blocks = 0;
  const source = new FencedText(text);
  const { lines } = source;
  // By line, the next one that opens a block, and whether it is inside a list item.
  const nextOpen: number[] = [];
  for (let index = lines.length - 1, next = lines.length; index >= 0; index -= 1) {
    nextOpen[index] = next;
    const { marker, after } = source.line(index);
    if (marker !== "" && namedBlock(after) !== null) next = index;
  }
  const inList: boolean[] = [];
  for (let index = 0, list = false; index < lines.length; index += 1) {
    const { listed, indent } = source.line(index);
    if (listed) list = true;
    else if (indent === 0 && lines[index] !== "") list = false;
    inList[index] = list;
  }
  const flush = () => {
    const joined = kept.join("\n");
    if (joined !== "") parts.push({ kind: "text", text: joined });
    kept = [];
  };
  const addWords = (cardType: LeadCardType | null, words: ReadonlyArray<string>) => {
    const shown = words.filter(Boolean);
    if (shown.length > 0) parts.push({ kind: "fallback", cardType, lines: shown });
  };
  const addPlainCard = (value: Json) => {
    flush();
    addWords(value.type as LeadCardType, readableLines(value));
    issues.push(`card: write it in a ${LEAD_CARD_FENCE} block`);
  };

  for (let index = 0; index < lines.length; index += 1) {
    const current = lines[index] ?? "";
    const line = source.line(index);
    let named = line.marker === "" ? null : namedBlock(line.after);
    let { marker } = line;
    let plain = line.quote > 0 || line.listed || (line.indent > 0 && inList[index] === true);

    if (named === null && line.marker !== "") {
      const ordinary = line.marker === "~" || !line.after.includes("`");
      const end = source.quoteEnd(index, lines.length);
      const closed = ordinary ? source.close(index, end) : -1;
      // A quote that ends closes the code blocks in it.
      const close = closed === -1 && ordinary && line.quote > 0 ? end - 1 : closed;
      const language = line.after.trim().toLowerCase();
      if (ordinary && (language === "" || language === "json" || language === "jsonc")) {
        const body = lines
          .slice(
            index + 1,
            closed === -1 ? Math.min(end, index + 60) : Math.min(closed, index + 60),
          )
          .map((row) => unquoted(row, line.quote))
          .join("\n");
        if (closed !== -1 && closed - index < 60 && body.length <= MAX_PLAIN_CARD) {
          const value = plainCard(body);
          if (value !== null) {
            addPlainCard(value);
            index = closed;
            continue;
          }
        } else if (closed === -1 && streaming && mayBePlainCard(body)) {
          flush();
          parts.push({ kind: "pending" });
          break;
        }
      }
      // An ordinary code block that closes may quote a card as an example; it stays code.
      for (; index < close; index += 1) kept.push(lines[index] ?? "");
      kept.push(lines[index] ?? "");
      continue;
    }

    if (named === null && current[line.start] === "{") {
      const start = current.slice(line.start);
      if (start.slice(0, 300).includes('"type"') || start.length < 300) {
        const rows = [start];
        for (
          let at = index + 1, size = start.length;
          at < lines.length && at < index + 40;
          at += 1
        ) {
          const row = unquoted(lines[at] ?? "", line.quote);
          size += row.length;
          if (size > MAX_PLAIN_CARD) break;
          rows.push(row);
          // Enough to tell that this is other code.
          if (rows.length === 4 && !rows.join("").includes('"type"')) break;
        }
        const body = rows.join("\n").slice(0, MAX_PLAIN_CARD);
        const length = objectLength(body);
        const end = length === -1 ? -1 : body.indexOf("\n", length);
        const tail = length === -1 ? "" : body.slice(length, end === -1 ? undefined : end);
        const value = length === -1 || tail.trim() !== "" ? null : plainCard(body.slice(0, length));
        if (value !== null) {
          addPlainCard(value);
          index += body.slice(0, length).split("\n").length - 1;
          continue;
        }
        if (length === -1 && streaming && index + rows.length >= lines.length) {
          if (mayBePlainCard(body)) {
            flush();
            parts.push({ kind: "pending" });
            break;
          }
        }
      }
    }

    if (named === null) {
      // A block that starts in the middle of a line.
      const middle = /(?<!`)`{3,}[ \t]{0,4}(?=[{.]{0,2}(?:json\s)?vzn)/i.exec(current);
      const block =
        middle === null ? null : namedBlock(current.slice(middle.index + middle[0].length));
      const json = block?.rest.trim() || lines[index + 1]?.trim() || "";
      if (middle === null || block === null || !/^[{[]/.test(json)) {
        kept.push(current);
        continue;
      }
      kept.push(current.slice(0, middle.index).trimEnd());
      named = block;
      marker = "`";
      plain = true;
    }

    flush();
    if (++blocks > MAX_BLOCKS) {
      issues.push("too many blocks in one reply");
      addWords(
        null,
        lines.slice(index).map((row) => guessedWords(row).slice(0, MAX_LINE)),
      );
      break;
    }
    const { fence, exact, rest: after } = named;
    const limit = source.quoteEnd(index, nextOpen[index] ?? lines.length);
    const body: string[] = [after];
    let end = index;
    let closed = false;
    for (let at = index; at < limit; at += 1) {
      const row = at === index ? after : unquoted(lines[at] ?? "", line.quote);
      if (at > index) {
        const other = source.line(at);
        closed =
          other.marker === marker &&
          other.length >= (line.length || 3) &&
          other.quote === line.quote &&
          !other.listed &&
          other.after.trim() === "";
        end = at;
        if (closed) break;
        body.push(row);
      }
      // The JSON and its closing fence on one line.
      const inline = beforeInlineClose(row, marker);
      if (inline !== null) {
        body[body.length - 1] = inline;
        closed = true;
        break;
      }
    }
    let blockText = body.join("\n");
    if (!closed) {
      if (streaming) {
        parts.push({ kind: "pending" });
        index = limit - 1;
        continue;
      }
      let length = unclosedBody(blockText);
      // What is left of a quoted line must not be read again as the agent's own.
      if (plain || !exact) {
        const lineEnd = blockText.indexOf("\n", length);
        length = line.quote > 0 || lineEnd === -1 ? blockText.length : lineEnd;
      }
      index = source.replaceBefore(limit, blockText.slice(length)) - 1;
      blockText = blockText.slice(0, length);
      issues.push(`${fence} block has no closing fence`);
    } else index = end;

    const result = readBody(fence, blockText);
    if (!exact) issues.push(`name the block ${fence}`);
    else if (plain && line.quote === 0) issues.push(`${fence} block must not be inside a list`);
    // A quoted card is someone else's words, so nothing in it can be pressed.
    if (line.quote === 0) issues.push(...result.issues);
    for (const part of result.parts) {
      if (part.kind === "card" && (plain || !exact)) {
        addWords(part.card.type, [...readableLines(part.card), ...part.more]);
      } else if (part.kind === "status" && (plain || !exact)) {
        addWords(null, [...readableLines(part.status), ...part.more]);
      } else if (part.kind === "card" && ++cards > L.cardsPerReply) {
        issues.push(`a reply takes at most ${L.cardsPerReply} cards`);
        addWords(part.card.type, [...readableLines(part.card), ...part.more]);
      } else if (part.kind === "status" && ++statuses > 1) {
        issues.push("a reply takes one status block");
        addWords(null, [...readableLines(part.status), ...part.more]);
      } else parts.push(part);
    }
  }
  flush();
  return { parts, issues: [...new Set(issues)] };
}

/** The reply's own words around its blocks. */
export function leadReplyText(reply: LeadReply): string {
  return reply.parts
    .flatMap((part) => (part.kind === "text" ? [part.text] : []))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The cards a reply shows, in order: the numbering every client and the server use for a tap. */
export function leadReplyCards(text: string): ReadonlyArray<LeadCard> {
  return readLeadReply(text).parts.flatMap((part) => (part.kind === "card" ? [part.card] : []));
}
