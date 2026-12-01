import {
  ACCESSORY_IDS,
  AGENT_COLORS,
  FACE_IDS,
  SHAPE_IDS,
  type AccessoryId,
  type AgentColor,
  type FaceId,
  type ShapeId,
  type VznAgent,
} from "../agents";
import {
  BEARD_STYLES,
  EXPRESSIONS,
  EXTRAS,
  FX_STYLES,
  GLASSES_STYLES,
  HAIR_STYLES,
  HAT_STYLES,
  MASK_STYLES,
  MAX_FX_FRAMES,
  MOUTH_STYLES,
  PORTRAIT_SIZE,
  type Extra,
  type HatStyle,
  type PortraitSpec,
} from "../portraits/portrait";
import defaultSidekicks from "./defaultSidekicks.json";

/**
 * A blob face for a sidekick, in the same fields a crew agent's file uses (`color`, `face`,
 * `shape`, `accessory`). A sidekick with a portrait uses a `PortraitSpec` instead.
 */
export interface SidekickBlobFace {
  readonly color?: AgentColor;
  readonly face?: FaceId;
  readonly shape?: ShapeId;
  readonly accessory?: AccessoryId;
}

export type SidekickFace = PortraitSpec | SidekickBlobFace;

/** Where a roster entry came from, so a regenerate never replaces what the user wrote. */
export type SidekickSource = "default" | "designed" | "user";

export interface SidekickEntry {
  readonly name: string;
  readonly role?: string;
  readonly face?: SidekickFace;
  readonly source?: SidekickSource;
}

export const SIDEKICK_NAME_MAX = 24;
export const SIDEKICK_ROLE_MAX = 80;
const MAX_ROSTER = 12;
const HEX = /^#[0-9a-f]{6}$/i;

const isPortraitFace = (face: SidekickFace): face is PortraitSpec => "skin" in face;

/** Plain text, one line, at most 24 characters; null when nothing usable is left. */
export function clampSidekickName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw
    .replace(/[\u0000-\u001f\u007f<>[\]{}`"*_#|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return null;
  const clamped = [...name].slice(0, SIDEKICK_NAME_MAX).join("").trim();
  return clamped || null;
}

function clampRole(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const role = raw
    .replace(/[\u0000-\u001f\u007f<>`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return role ? [...role].slice(0, SIDEKICK_ROLE_MAX).join("").trim() : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const PORTRAIT_ENUMS: Record<string, ReadonlyArray<string>> = {
  expression: EXPRESSIONS,
  hairStyle: HAIR_STYLES,
  beard: BEARD_STYLES,
  mouth: MOUTH_STYLES,
  glasses: GLASSES_STYLES,
  hat: HAT_STYLES,
  mask: MASK_STYLES,
  fx: FX_STYLES,
};
const PORTRAIT_COLORS = [
  "skin",
  "hair",
  "eyes",
  "beardColor",
  "glassesColor",
  "hatColor",
  "hatBand",
  "maskColor",
  "maskAccent",
  "accent",
  "fxColor",
] as const;

function strictGrid(value: unknown, palette: Readonly<Record<string, string>>) {
  if (!Array.isArray(value) || value.length === 0 || value.length > PORTRAIT_SIZE) return null;
  for (const row of value) {
    if (typeof row !== "string") return null;
    const cells = [...row];
    if (cells.length > PORTRAIT_SIZE) return null;
    if (cells.some((cell) => cell !== "." && !Object.hasOwn(palette, cell))) return null;
  }
  return value as ReadonlyArray<string>;
}

/**
 * A portrait checked strictly: every key known, every colour a hex, every style one the app
 * draws, and pixel grids that only use their palette. Anything else rejects the whole face, so a
 * model's guess never half-renders.
 */
export function strictPortraitSpec(raw: unknown): PortraitSpec | null {
  if (!isRecord(raw)) return null;
  const known = new Set<string>([
    ...PORTRAIT_COLORS,
    ...Object.keys(PORTRAIT_ENUMS),
    "extras",
    "pixels",
    "fxFrames",
    "palette",
  ]);
  if (Object.keys(raw).some((key) => !known.has(key))) return null;
  if (typeof raw.skin !== "string" || !HEX.test(raw.skin)) return null;
  for (const key of PORTRAIT_COLORS) {
    const value = raw[key];
    if (value !== undefined && (typeof value !== "string" || !HEX.test(value))) return null;
  }
  for (const [key, options] of Object.entries(PORTRAIT_ENUMS)) {
    const value = raw[key];
    if (value !== undefined && (typeof value !== "string" || !options.includes(value))) return null;
  }
  if (raw.extras !== undefined) {
    if (!Array.isArray(raw.extras)) return null;
    if (raw.extras.some((extra) => !(EXTRAS as ReadonlyArray<unknown>).includes(extra))) {
      return null;
    }
  }
  let palette: Record<string, string> = {};
  if (raw.palette !== undefined) {
    if (!isRecord(raw.palette)) return null;
    for (const [key, value] of Object.entries(raw.palette)) {
      if ([...key].length !== 1 || key === "." || typeof value !== "string" || !HEX.test(value)) {
        return null;
      }
    }
    palette = raw.palette as Record<string, string>;
  }
  if (raw.pixels !== undefined && strictGrid(raw.pixels, palette) === null) return null;
  if (raw.fxFrames !== undefined) {
    if (!Array.isArray(raw.fxFrames) || raw.fxFrames.length > MAX_FX_FRAMES) return null;
    if (raw.fxFrames.some((frame) => strictGrid(frame, palette) === null)) return null;
  }
  return raw as unknown as PortraitSpec;
}

/** A blob face checked strictly against the crew's colours, faces, shapes and accessories. */
function strictBlobFace(raw: unknown): SidekickBlobFace | null {
  if (!isRecord(raw)) return null;
  const fields: Record<string, ReadonlyArray<string>> = {
    color: Object.keys(AGENT_COLORS),
    face: FACE_IDS,
    shape: SHAPE_IDS,
    accessory: ACCESSORY_IDS,
  };
  const keys = Object.keys(raw);
  if (keys.length === 0) return null;
  for (const key of keys) {
    const options = fields[key];
    const value = raw[key];
    if (!options || typeof value !== "string" || !options.includes(value)) return null;
  }
  return raw as SidekickBlobFace;
}

/** A face in either schema, checked strictly; null rejects it. */
export function strictSidekickFace(raw: unknown): SidekickFace | null {
  if (!isRecord(raw)) return null;
  return "skin" in raw ? strictPortraitSpec(raw) : strictBlobFace(raw);
}

/** One roster entry; a bad face is dropped (the sidekick then wears a derived one). */
function parseEntry(raw: unknown, source?: SidekickSource): SidekickEntry | null {
  if (!isRecord(raw)) return null;
  const name = clampSidekickName(raw.name);
  if (!name) return null;
  const role = clampRole(raw.role);
  const face = raw.face === undefined ? null : strictSidekickFace(raw.face);
  const stored = raw.source;
  const entrySource =
    source ??
    (stored === "default" || stored === "designed" || stored === "user" ? stored : undefined);
  return {
    name,
    ...(role ? { role } : {}),
    ...(face ? { face } : {}),
    ...(entrySource ? { source: entrySource } : {}),
  };
}

/** Entries kept in order, without blank or repeated names (compared case-insensitively). */
function dedupe(entries: ReadonlyArray<SidekickEntry | null>): ReadonlyArray<SidekickEntry> {
  const seen = new Set<string>();
  const kept: SidekickEntry[] = [];
  for (const entry of entries) {
    if (!entry || seen.has(entry.name.toLowerCase())) continue;
    seen.add(entry.name.toLowerCase());
    kept.push(entry);
  }
  return kept.slice(0, MAX_ROSTER);
}

/** The roster saved in an agent's file (`sidekicks`, JSON); undefined when it has none. */
export function parseSidekickRoster(
  json: string | undefined,
): ReadonlyArray<SidekickEntry> | undefined {
  if (json === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value)) return undefined;
  return dedupe(value.map((entry) => parseEntry(entry)));
}

export const serializeSidekickRoster = (roster: ReadonlyArray<SidekickEntry>) =>
  JSON.stringify(roster);

/**
 * The hand-designed rosters for the built-in crew, keyed by agent id. The data file is Walter's
 * `reports/sidekicks/sidekicks.json` as is; replace it to change the defaults.
 */
export const DEFAULT_SIDEKICK_ROSTERS: ReadonlyMap<string, ReadonlyArray<SidekickEntry>> = new Map(
  Object.entries(defaultSidekicks as Record<string, unknown>).flatMap(([agent, list]) =>
    Array.isArray(list) ? [[agent, dedupe(list.map((entry) => parseEntry(entry, "default")))]] : [],
  ),
);

/** An agent's own roster when it saved one, else its built-in default, else none. */
export function sidekickRoster(
  agent: Pick<VznAgent, "name" | "sidekicks">,
): ReadonlyArray<SidekickEntry> {
  return parseSidekickRoster(agent.sidekicks) ?? DEFAULT_SIDEKICK_ROSTERS.get(agent.name) ?? [];
}

/** Whether the agent still needs a design pass: a custom agent with no roster of its own. */
export function needsSidekickDesign(agent: Pick<VznAgent, "name" | "sidekicks">): boolean {
  return agent.sidekicks === undefined && !DEFAULT_SIDEKICK_ROSTERS.has(agent.name);
}

/**
 * New designs replace the designed and default entries but keep every one the user wrote or
 * edited, in place, and never repeat one of their names.
 */
export function mergeDesignedRoster(
  current: ReadonlyArray<SidekickEntry>,
  designed: ReadonlyArray<SidekickEntry>,
): ReadonlyArray<SidekickEntry> {
  const kept = current.filter((entry) => entry.source === "user");
  return dedupe([...kept, ...designed.map((entry) => ({ ...entry, source: "designed" as const }))]);
}

// ── Names ────────────────────────────────────────────────────────────────────────────────────

export interface SidekickSpawn {
  readonly key: string;
  /** When it started, as an ISO time; spawns are named in this order. */
  readonly startedAt: string;
  /** When it finished, or null while it still runs. Its name is free again after this. */
  readonly endedAt: string | null;
}

export interface SidekickName {
  readonly name: string;
  /** The roster entry it took, or null for a numbered fallback name. */
  readonly entry: SidekickEntry | null;
  readonly index: number;
}

/**
 * Names an agent's unnamed subagents from its roster: each takes the first roster name no
 * running sibling holds, and a name comes free when its holder finishes. A name the crew uses
 * (`reserved`) is skipped. With the roster used up, it falls back to "<Parent> · n" with the
 * smallest number no running one holds.
 */
export function assignSidekickNames(
  parentLabel: string,
  roster: ReadonlyArray<SidekickEntry>,
  spawns: ReadonlyArray<SidekickSpawn>,
  reserved: ReadonlyArray<string> = [],
): ReadonlyMap<string, SidekickName> {
  const blocked = new Set(reserved.map((name) => name.toLowerCase()));
  const usable = roster
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !blocked.has(entry.name.toLowerCase()));
  const ordered = spawns.toSorted(
    (a, b) => a.startedAt.localeCompare(b.startedAt) || a.key.localeCompare(b.key),
  );
  const holders: Array<{ readonly name: string; readonly endedAt: string | null }> = [];
  const assigned = new Map<string, SidekickName>();
  for (const spawn of ordered) {
    const busy = new Set(
      holders
        .filter((holder) => holder.endedAt === null || holder.endedAt > spawn.startedAt)
        .map((holder) => holder.name.toLowerCase()),
    );
    const free = usable.find(({ entry }) => !busy.has(entry.name.toLowerCase()));
    let named: SidekickName;
    if (free) {
      named = { name: free.entry.name, entry: free.entry, index: free.index };
    } else {
      let ordinal = 1;
      while (busy.has(`${parentLabel} · ${ordinal}`.toLowerCase())) ordinal += 1;
      named = {
        name: `${parentLabel} · ${ordinal}`,
        entry: null,
        index: roster.length + ordinal - 1,
      };
    }
    holders.push({ name: named.name, endedAt: spawn.endedAt });
    assigned.set(spawn.key, named);
  }
  return assigned;
}

// ── Faces ────────────────────────────────────────────────────────────────────────────────────

/** What `AgentFace` draws: the parent's look with the sidekick's changes. */
export type SidekickLook = Pick<
  VznAgent,
  "hex" | "faceId" | "shapeId" | "accessoryId" | "faceShape"
> & {
  readonly portraitSpec?: PortraitSpec;
  readonly name: string;
};

const JUNIOR_ACCESSORIES: ReadonlyArray<AccessoryId> = [
  "cap",
  "beanie",
  "party",
  "headphones",
  "antenna",
  "flower",
  "bowtie",
  "bunny",
  "glasses",
];
const JUNIOR_HATS: ReadonlyArray<HatStyle> = ["cap", "beanie", "flatcap", "porkpie"];
const JUNIOR_MARKS: ReadonlyArray<Extra> = ["freckles", "blush"];
/** Grown-up details a junior face leaves off. */
const GROWN_EXTRAS = new Set<Extra>([
  "scar",
  "eyepatch",
  "cigarette",
  "pipe",
  "nosescar",
  "greytemples",
  "chingrooves",
]);

function hashOf(text: string) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash);
}

function pickOther<T>(options: ReadonlyArray<T>, avoid: T | undefined, seed: number): T {
  const pool = options.filter((option) => option !== avoid);
  return pool[seed % pool.length] ?? options[0]!;
}

/**
 * A procedural sidekick face from its parent's: the same palette and style, with a younger
 * expression, no beard or scars, a junior mark (freckles or blush) and a hat or accessory the
 * parent doesn't wear. The same name always gives the same face.
 */
export function deriveSidekickLook(
  parent: Pick<
    VznAgent,
    "name" | "hex" | "faceId" | "shapeId" | "accessoryId" | "faceShape" | "portraitSpec"
  >,
  name: string,
): SidekickLook {
  const seed = hashOf(`${parent.name}:${name}`);
  const base = {
    hex: parent.hex,
    faceShape: parent.faceShape,
    shapeId: parent.shapeId,
    name,
  };
  if (parent.portraitSpec) {
    const {
      beard: _beard,
      beardColor: _beardColor,
      pixels: _pixels,
      fxFrames: _fxFrames,
      palette: _palette,
      mask: _mask,
      maskColor: _maskColor,
      maskAccent: _maskAccent,
      ...rest
    } = parent.portraitSpec;
    const extras = (rest.extras ?? []).filter((extra) => !GROWN_EXTRAS.has(extra));
    const mark = JUNIOR_MARKS[seed % JUNIOR_MARKS.length]!;
    const portraitSpec: PortraitSpec = {
      ...rest,
      expression: seed % 2 === 0 ? "happy" : "sly",
      mouth: seed % 3 === 0 ? "grin" : "smile",
      hat: pickOther(JUNIOR_HATS, rest.hat, seed),
      hatColor: rest.accent ?? rest.hair ?? parent.hex,
      extras: [...new Set([...extras, mark])],
    };
    return {
      ...base,
      faceId: parent.faceId,
      accessoryId: "none",
      portraitSpec,
    };
  }
  return {
    ...base,
    faceId: pickOther(FACE_IDS, parent.faceId, seed),
    accessoryId: pickOther(JUNIOR_ACCESSORIES, parent.accessoryId, seed),
  };
}

/** The face a sidekick wears: its designed face when it has one, else one derived from its parent's. */
export function sidekickLook(
  parent: Parameters<typeof deriveSidekickLook>[0],
  name: string,
  entry: SidekickEntry | null,
): SidekickLook {
  const face = entry?.face;
  if (!face) return deriveSidekickLook(parent, name);
  if (isPortraitFace(face)) {
    return {
      hex: parent.hex,
      faceId: parent.faceId,
      shapeId: parent.shapeId,
      accessoryId: "none",
      faceShape: parent.faceShape,
      portraitSpec: face,
      name,
    };
  }
  const { portraitSpec: _portraitSpec, ...blobParent } = parent;
  const derived = deriveSidekickLook(blobParent, name);
  return {
    ...derived,
    hex: face.color ? AGENT_COLORS[face.color] : parent.hex,
    faceId: face.face ?? derived.faceId,
    shapeId: face.shape ?? parent.shapeId,
    accessoryId: face.accessory ?? derived.accessoryId,
  };
}

// ── Design pass ──────────────────────────────────────────────────────────────────────────────

/** The face fields a model may use, written from the app's own lists so they never drift. */
export function sidekickFaceSchema(): string {
  const list = (values: ReadonlyArray<string>) => values.join(" | ");
  return [
    "A face is either a portrait or a blob face.",
    "Portrait (preferred): an object with",
    `  skin: "#rrggbb" (required); hair, eyes, beardColor, glassesColor, hatColor, hatBand, accent, fxColor: "#rrggbb"`,
    `  expression: ${list(EXPRESSIONS)}`,
    `  hairStyle: ${list(HAIR_STYLES)}`,
    `  mouth: ${list(MOUTH_STYLES)}`,
    `  glasses: ${list(GLASSES_STYLES)}`,
    `  hat: ${list(HAT_STYLES)}`,
    `  extras: array of ${list(EXTRAS)}`,
    `  fx: ${list(FX_STYLES)}`,
    "Blob face: an object with",
    `  color: ${list(Object.keys(AGENT_COLORS))}`,
    `  face: ${list(FACE_IDS)}`,
    `  shape: ${list(SHAPE_IDS)}`,
    `  accessory: ${list(ACCESSORY_IDS)}`,
  ].join("\n");
}

/** The JSON array in a model's reply, with or without a code fence around it. */
function replyJson(reply: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(reply)?.[1];
  const text = fenced ?? reply;
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The sidekicks a model designed, checked strictly. A sidekick with a bad face keeps its name
 * and wears a derived face; one with no usable name, or a name the crew already uses, is
 * dropped. Null when nothing usable is left, so the caller falls back to derived faces.
 */
export function parseDesignedSidekicks(
  reply: string,
  avoid: ReadonlyArray<string> = [],
): ReadonlyArray<SidekickEntry> | null {
  const value = replyJson(reply);
  if (!Array.isArray(value)) return null;
  const blocked = new Set(avoid.map((name) => name.toLowerCase()));
  const entries = dedupe(value.map((entry) => parseEntry(entry, "designed"))).filter(
    (entry) => !blocked.has(entry.name.toLowerCase()),
  );
  return entries.length > 0 ? entries.slice(0, 3) : null;
}
