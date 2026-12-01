import {
  VznModsError,
  type VznMod,
  type VznModKind,
  type VznModsListResult,
  type VznModsReadInput,
  type VznModsRemoveInput,
  type VznModsUpdateInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { vznHomeDirectory } from "../vznHome.ts";

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const KINDS: ReadonlyArray<VznModKind> = ["panel", "theme", "visualizer"];
// Sent whole to the client that opens the panel; larger pages stay on disk.
const MAX_HTML_BYTES = 512 * 1024;

const fail = (message: string) => new VznModsError({ message });

// Outside ~/.claude, which Claude Code treats as protected, so a session can write mods without
// an approval for every file.
const modsDirectory = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;
  return path.join(yield* vznHomeDirectory, "mods");
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function parseJson(contents: string): unknown {
  try {
    return JSON.parse(contents);
  } catch {
    return undefined;
  }
}

// Hand-edited files, so keep them indented.
const formatManifest = (manifest: Record<string, unknown>) =>
  `${JSON.stringify(manifest, null, 2)}\n`;

/** Reads a mod's `mod.json`; anything unreadable is skipped rather than failing the list. */
export function parseVznManifest(id: string, contents: string, directory: string): VznMod | null {
  const parsed = parseJson(contents);
  if (!isRecord(parsed) || !ID.test(id)) return null;
  const kind = KINDS.find((candidate) => candidate === parsed.kind) ?? "panel";
  const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : id;
  return {
    id,
    name: name.slice(0, 80),
    description: typeof parsed.description === "string" ? parsed.description.slice(0, 500) : "",
    kind,
    ...(typeof parsed.icon === "string" ? { icon: parsed.icon.slice(0, 40) } : {}),
    enabled: parsed.enabled !== false,
    pinned: parsed.pinned !== false,
    order: typeof parsed.order === "number" && Number.isFinite(parsed.order) ? parsed.order : 0,
    ...(isRecord(parsed.config) ? { config: parsed.config } : {}),
    directory,
  };
}

export const listVznMods = Effect.fn("VznModFiles.list")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* modsDirectory();
  yield* ensureVznModsGuide();
  const entries = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const mods: VznMod[] = [];
  for (const entry of entries.toSorted()) {
    if (!ID.test(entry)) continue;
    const folder = path.join(directory, entry);
    const manifestPath = path.join(folder, "mod.json");
    const contents = yield* fileSystem
      .readFileString(manifestPath)
      .pipe(Effect.orElseSucceed(() => null));
    if (contents === null) continue;
    const manifest = parseVznManifest(entry, contents, folder);
    if (manifest === null) continue;
    // The page's time, so a panel reloads when the agent rewrites it.
    const info = yield* fileSystem
      .stat(path.join(folder, manifest.kind === "panel" ? "index.html" : "mod.json"))
      .pipe(Effect.orElseSucceed(() => null));
    const mtime = info?.mtime;
    mods.push({
      ...manifest,
      ...(mtime && mtime._tag === "Some" ? { updatedAt: mtime.value.toISOString() } : {}),
    });
  }
  mods.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return { directory, mods } satisfies VznModsListResult;
});

export const readVznMod = Effect.fn("VznModFiles.read")(function* (input: VznModsReadInput) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!ID.test(input.id)) return { html: null };
  const htmlPath = path.join(yield* modsDirectory(), input.id, "index.html");
  const size = yield* fileSystem.stat(htmlPath).pipe(
    Effect.map((stat) => Number(stat.size)),
    Effect.orElseSucceed(() => null),
  );
  if (size === null || size > MAX_HTML_BYTES) return { html: null };
  const html = yield* fileSystem.readFileString(htmlPath).pipe(Effect.orElseSucceed(() => null));
  return { html };
});

export const updateVznMod = Effect.fn("VznModFiles.update")(function* (input: VznModsUpdateInput) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!ID.test(input.id)) return { updated: false };
  const manifestPath = path.join(yield* modsDirectory(), input.id, "mod.json");
  const contents = yield* fileSystem
    .readFileString(manifestPath)
    .pipe(Effect.mapError(() => fail(`No mod named ${input.id}.`)));
  const manifest = parseJson(contents);
  if (manifest === undefined) return yield* fail(`${manifestPath} isn't valid JSON.`);
  if (!isRecord(manifest)) return yield* fail(`${manifestPath} isn't a mod manifest.`);
  const next = {
    ...manifest,
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
    ...(input.order !== undefined ? { order: input.order } : {}),
  };
  yield* fileSystem
    .writeFileString(manifestPath, formatManifest(next))
    .pipe(Effect.mapError(() => fail(`Couldn't write ${manifestPath}.`)));
  return { updated: true };
});

export const removeVznMod = Effect.fn("VznModFiles.remove")(function* (input: VznModsRemoveInput) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!ID.test(input.id)) return { removed: false };
  const removed = yield* fileSystem
    .remove(path.join(yield* modsDirectory(), input.id), { recursive: true })
    .pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  return { removed };
});

/** What an agent reads before building a mod; kept in the mods folder so any session can find it. */
const VZN_MODS_GUIDE = `# Building a VZN mod

A mod is something the user adds to VZN. Each mod is a folder in this directory named by its id
(lowercase letters, digits and hyphens, like \`spend-tracker\`). VZN lists it within a few seconds.

## mod.json

{
  "name": "Spend tracker",
  "description": "One line on what it shows",
  "kind": "panel",            // "panel" (a sidebar page), "theme" or "visualizer"
  "icon": "coins",            // optional, one of the icons listed below
  "enabled": true,
  "pinned": true,             // shows in the left sidebar
  "order": 0,
  "config": {}                // optional, kind-specific
}

Icons: activity, bar-chart, chart-pie, book-open, bot, calendar, check-square, clock, code, coins,
flame, gauge, git-branch, heart, layout-dashboard, list, music, notebook-pen, palette, rocket, star,
target, timer, trending-up, trophy, waves, zap.

## Panels: index.html

A panel is one self-contained HTML page in \`index.html\` (under 512 KB). VZN shows it in a sandbox:
no network requests, no external scripts, styles or fonts, no forms or nested frames, no access to
VZN's page. In the desktop app the page also cannot navigate away from itself; in a browser it
still can (an accepted risk), so never rely on the sandbox to keep data a panel reads private. Inline
all CSS and JS and
draw charts with inline SVG or canvas. Use VZN's colours so it fits the app: CSS variables
--vzn-bg, --vzn-card, --vzn-fg, --vzn-muted, --vzn-border, --vzn-accent, --vzn-success, --vzn-warning,
--vzn-danger and --vzn-font are set on :root, and the page background is already --vzn-bg.

The page gets a \`vzn\` object (wait for it with \`await vzn.ready\`). Every call returns a Promise:

- vzn.get("usage"): last 30 days. { totals: { tokens, costUsd, sessions, inputTokens, outputTokens,
  cacheReadTokens, cacheWriteTokens }, days: [{ day: "YYYY-MM-DD", tokens, costUsd }],
  models: [{ model, tokens, costUsd, share }] }
- vzn.get("limits"): plan windows. [{ label, kind: "session"|"weekly"|"monthly"|"other",
  usedPercent, resetsAt, windowMinutes }]
- vzn.get("threads"): chats, newest first; project and agent are names or null. [{ id, title,
  createdAt, updatedAt, project, agent, archived }]
- vzn.get("projects"): [{ id, name, chats }]
- vzn.get("agents"): [{ name, role, description, model, chats }]
- vzn.storage.get(key) / vzn.storage.set(key, value): JSON values kept for this mod.
- vzn.newChat(prompt): opens a new chat with the prompt in the composer for the user to send.
- vzn.openChat(id): opens a chat by its id.

Data can change; refresh on an interval of 30 seconds or more if the panel shows live numbers.

## Themes

kind "theme", with config.tokens mapping VZN's CSS variables to colours, for example
{ "--background": "#0b0b0c", "--foreground": "#ededed", "--card": "#161617", "--primary": "#6aa6ff",
"--muted-foreground": "#a1a1a6", "--border": "#262628", "--accent": "#202022" }.
Values must be colours; font tokens may also be font lists, radius and spacing tokens lengths
(px, rem, em, %, numbers), and shadow tokens plain shadows of lengths and colours. Anything else,
including url() and image-set(), is ignored with a warning in the console.
One theme is on at a time; turning one on in Settings > Mods turns the others off.

## Visualizers

kind "visualizer": a voice visualizer, with config = { style, code, prompt } as the voice settings
save it.

## Changing or removing

Edit the files in place to change a mod. The user turns mods on or off, pins, reorders and removes
them in the sidebar or Settings > Mods; keep the enabled, pinned and order values you find.
`;

/** Writes the guide when it is missing or out of date, and returns where it lives. */
export const ensureVznModsGuide = Effect.fn("VznModFiles.ensureGuide")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* modsDirectory();
  const guidePath = path.join(directory, "README.md");
  const current = yield* fileSystem
    .readFileString(guidePath)
    .pipe(Effect.orElseSucceed(() => null));
  if (current !== VZN_MODS_GUIDE) {
    yield* fileSystem
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.andThen(fileSystem.writeFileString(guidePath, VZN_MODS_GUIDE)), Effect.ignore);
  }
  return guidePath;
});

export function vznModsInstructions(guidePath: string): string {
  return `The user can extend this app, VZN, with mods: sidebar panels and dashboards, themes and voice visualizers. When they ask you to build, change or remove one (a mod, a custom dashboard, a panel, a sidebar feature or a theme), read ${guidePath} first and follow it.`;
}
