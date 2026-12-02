import {
  resolveSettings,
  type Settings as ClaudeSdkSettings,
} from "@anthropic-ai/claude-agent-sdk";
import {
  CLAUDE_AUTO_COMPACT_RESERVE_TOKENS,
  CLAUDE_COMPACT_POINT_DEFAULT,
  CLAUDE_COMPACT_POINT_KEYS,
  type ClaudeCompactThreadKind,
  type ServerClaudeCompaction,
  type ServerSettings,
} from "@t3tools/contracts";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const decodeCompactSettings = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      autoCompactEnabled: Schema.optionalKey(Schema.Unknown),
      autoCompactWindow: Schema.optionalKey(Schema.Unknown),
      modelSettings: Schema.optionalKey(Schema.Unknown),
    }),
  ),
);
const decodeEnvSettings = Schema.decodeUnknownEffect(
  fromLenientJson(
    Schema.StructWithRest(
      Schema.Struct({ env: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)) }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  ),
);
const decodeManagedSettings = Schema.decodeUnknownEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeWindow = Schema.decodeUnknownOption(Schema.Int);

/** The window Claude takes for a compaction point: it compacts the reserve short of it. */
const claudeCompactWindowFor = (point: number): number =>
  point + CLAUDE_AUTO_COMPACT_RESERVE_TOKENS;

/**
 * Every Claude thread re-reads its whole context on each call, so on a 1M model a long one gets
 * costly well before Claude's own limit. Without a choice from the user it compacts here instead.
 */
export const CLAUDE_DEFAULT_COMPACT_WINDOW = claudeCompactWindowFor(CLAUDE_COMPACT_POINT_DEFAULT);

/** What the user's provider and Claude settings say about when to compact. */
export type ClaudeCompactSetting =
  | { readonly kind: "off" | "unset" | "auto" | "perModel" }
  | { readonly kind: "tokens"; readonly window: number };

/** Claude Code's isEnvTruthy. */
function isClaudeEnvTruthy(value: string | undefined): boolean {
  return value !== undefined && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

/** A value from a settings `env` as text, since Claude also takes unquoted numbers and booleans. */
export function claudeSettingsEnvValue(env: unknown, name: string): string | undefined {
  if (typeof env !== "object" || env === null) return undefined;
  const value: unknown = Reflect.get(env, name);
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
}

const WINDOW_MIN = 100_000;
const WINDOW_MAX = 1_000_000;

/** A window key in a settings file. Claude ignores one under its minimum and caps a larger one. */
const validWindow = (value: unknown) => {
  const selected = Option.getOrUndefined(decodeWindow(value));
  return selected !== undefined && selected >= WINDOW_MIN
    ? Math.min(selected, WINDOW_MAX)
    : undefined;
};

/** A whole number as Claude reads one: exponents, digit groups, else the leading digits. */
function parseClaudeInt(text: string): number {
  if (text.length <= 32) {
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)e[+-]?\d+$/i.test(text)) {
      const value = Number(text);
      return Number.isInteger(value) ? value : Number.NaN;
    }
    if (/^[+-]?\d{1,3}([_,\u00A0\u202F ])\d{3}(?:\1\d{3})*$/.test(text)) {
      return Number.parseInt(text.replace(/[_,\u00A0\u202F ]/g, ""), 10);
    }
  }
  return Number.parseInt(text, 10);
}

/** CLAUDE_CODE_AUTO_COMPACT_WINDOW as Claude reads it, with k and m suffixes. */
export function parseClaudeCompactWindowEnv(value: string): number | undefined {
  const text = value.trim();
  const unit = { k: 1_000, m: 1_000_000 }[text.slice(-1).toLowerCase()];
  const tokens = Math.round(
    unit === undefined ? parseClaudeInt(text) : Number.parseFloat(text) * unit,
  );
  if (!Number.isSafeInteger(tokens) || tokens < 1) return undefined;
  return Math.min(Math.max(tokens, WINDOW_MIN), WINDOW_MAX);
}

/** One name for a model's plain, [1m], dated, Bedrock and Vertex spellings. */
function canonicalClaudeModel(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/(?:\[[12]m\])+$/, "")
    .replace(/^.*\//, "")
    .replace(/^(?:[a-z-]+\.)?anthropic\./, "")
    .replace(/(\d)\.(?=\d)/g, "$1-")
    .replace(/(?:-v\d+)?(?::\d+)?$/, "")
    .replace(/[@-]\d{8}$/, "")
    .replace(/@(?:latest|default)$/, "")
    .replace(/-latest$/, "")
    .replace(/^(claude-(?:opus|sonnet)-4)-0$/, "$1");
}

/** An entry under the model's own name wins, then another spelling, then its family's alias. */
function modelEntries(models: object, model: string): ReadonlyArray<unknown> {
  const canonical = canonicalClaudeModel(model);
  const own = model.replace(/\[1m\]$/i, "");
  const family = /^claude-(?:[\d-]+-)?([a-z]+)/.exec(canonical)?.[1];
  const entries = Object.entries(models);
  return [
    ...entries.filter(([key]) => key === own),
    ...entries.filter(([key]) => key !== own && canonicalClaudeModel(key) === canonical),
    ...entries.filter(([key]) => {
      const alias = canonicalClaudeModel(key);
      return (alias === "opusplan" ? "sonnet" : alias) === family;
    }),
    // These can name several models, so whether they cover this one is left to Claude.
    ...entries
      .filter(([key]) => /^(?:arn:|(?:best|default)(?:\[[12]m\])?$)/i.test(key.trim()))
      .filter(([key]) => canonicalClaudeModel(key) !== canonical)
      // The best model is an Opus or a Fable.
      .filter(
        ([key]) => canonicalClaudeModel(key) !== "best" || family === "opus" || family === "fable",
      )
      .map(([key]) => [key, { autoCompactWindow: "auto" }] as const),
  ].map(([, entry]) => entry);
}

function settingFrom(settings: unknown, model: string | null): ClaudeCompactSetting | undefined {
  if (typeof settings !== "object" || settings === null) return undefined;
  const models = Reflect.get(settings, "modelSettings");
  if (typeof models === "object" && models !== null) {
    const entries = model === null ? Object.values(models) : modelEntries(models, model);
    const windows = entries.flatMap((entry): ReadonlyArray<"auto" | number> => {
      const window: unknown =
        typeof entry === "object" && entry !== null
          ? Reflect.get(entry, "autoCompactWindow")
          : undefined;
      if (window === "auto") return ["auto"];
      const tokens = validWindow(window);
      return tokens === undefined ? [] : [tokens];
    });
    if (windows.length > 0) {
      if (model === null) return { kind: "perModel" };
      const window = windows[0]!;
      return window === "auto" ? { kind: "auto" } : { kind: "tokens", window };
    }
  }
  const window = validWindow(Reflect.get(settings, "autoCompactWindow"));
  return window === undefined ? undefined : { kind: "tokens", window };
}

/**
 * What an organization's managed settings say, which rank above every other file. The SDK finds
 * them on disk; the copy the server sent is only in Claude's own cache.
 */
export const readClaudeManagedSettings = Effect.fn("readClaudeManagedSettings")(function* (
  homePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const remote = yield* fileSystem.readFileString(path.join(homePath, "remote-settings.json")).pipe(
    Effect.flatMap(decodeManagedSettings),
    Effect.orElseSucceed(() => undefined),
  );
  return yield* Effect.tryPromise({
    try: () =>
      resolveSettings({
        settingSources: [],
        ...(remote === undefined ? {} : { serverManagedSettings: remote as ClaudeSdkSettings }),
      }),
    // Without them Claude's other settings still decide.
    catch: () => "unreadable" as const,
  }).pipe(
    Effect.map((resolved): ClaudeSdkSettings | undefined => resolved.effective),
    Effect.orElseSucceed(() => undefined),
  );
});

/**
 * Reads the setting Claude would follow on its own, in its precedence order. `model` null asks for
 * any model, where a per-model value answers "perModel".
 */
export const resolveClaudeCompactSetting = Effect.fn("resolveClaudeCompactSetting")(
  function* (input: {
    readonly autoCompactWindow: string;
    readonly managedSettings: ClaudeSdkSettings | undefined;
    readonly launchArgSettings: unknown;
    readonly settingsFiles: ReadonlyArray<string>;
    /** Claude's `.claude.json`, whose older auto-compaction switch applies when no setting does. */
    readonly accountConfigFile: string;
    readonly resolveEnv: (name: string) => Effect.Effect<string | undefined>;
    readonly model: string | null;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const managedEnv = input.managedSettings?.env;
    const resolveEnv = (name: string) => {
      const managed = claudeSettingsEnvValue(managedEnv, name);
      return managed === undefined ? input.resolveEnv(name) : Effect.succeed(managed);
    };
    // With auto-compaction off Claude never compacts, so there is no threshold to report.
    for (const name of ["DISABLE_COMPACT", "DISABLE_AUTO_COMPACT"]) {
      if (isClaudeEnvTruthy(yield* resolveEnv(name))) return { kind: "off" } as const;
    }
    const layers: Array<unknown> = [input.managedSettings, input.launchArgSettings];
    for (const settingsFile of input.settingsFiles) {
      layers.push(
        yield* fileSystem.readFileString(settingsFile).pipe(
          Effect.flatMap(decodeCompactSettings),
          Effect.orElseSucceed(() => undefined),
        ),
      );
    }
    const accountConfig = yield* fileSystem.readFileString(input.accountConfigFile).pipe(
      Effect.flatMap(decodeCompactSettings),
      Effect.orElseSucceed(() => undefined),
    );
    for (const layer of [...layers, { autoCompactEnabled: accountConfig?.autoCompactEnabled }]) {
      if (typeof layer !== "object" || layer === null) continue;
      const enabled: unknown = Reflect.get(layer, "autoCompactEnabled");
      if (typeof enabled !== "boolean") continue;
      if (!enabled) return { kind: "off" } as const;
      break;
    }
    if (input.autoCompactWindow !== "") {
      return { kind: "tokens", window: Number(input.autoCompactWindow) } as const;
    }
    // Claude gives CLAUDE_CODE_AUTO_COMPACT_WINDOW precedence over the autoCompactWindow keys.
    const envValue = yield* resolveEnv("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
    const envWindow = envValue === undefined ? undefined : parseClaudeCompactWindowEnv(envValue);
    if (envWindow !== undefined) return { kind: "tokens", window: envWindow } as const;
    for (const layer of layers) {
      const setting = settingFrom(layer, input.model);
      if (setting !== undefined) return setting;
    }
    // A value we cannot read is still a choice, so it is left to Claude.
    return { kind: envValue?.trim() ? "auto" : "unset" } as const;
  },
);

/**
 * The window to compact a thread at, or "" to leave it to Claude. The user's slider for this kind of
 * thread wins. Otherwise their own setting does, except that a Space main chat or a delegated thread
 * never goes past VZN's default, which both start from.
 */
export function claudeCompactWindow(
  setting: ClaudeCompactSetting,
  kind: ClaudeCompactThreadKind,
  points: Partial<
    Pick<ServerSettings, (typeof CLAUDE_COMPACT_POINT_KEYS)[ClaudeCompactThreadKind]>
  >,
): string {
  if (setting.kind === "off") return "";
  const point = points[CLAUDE_COMPACT_POINT_KEYS[kind]] ?? null;
  if (point !== null) return String(claudeCompactWindowFor(point));
  if (kind !== "normal") {
    return String(
      setting.kind === "tokens"
        ? Math.min(setting.window, CLAUDE_DEFAULT_COMPACT_WINDOW)
        : CLAUDE_DEFAULT_COMPACT_WINDOW,
    );
  }
  if (setting.kind === "tokens") return String(setting.window);
  return setting.kind === "auto" ? "" : String(CLAUDE_DEFAULT_COMPACT_WINDOW);
}

/** What settings shows for a provider's untouched sliders, read outside any project. */
export const readServerClaudeCompaction = Effect.fn("readServerClaudeCompaction")(
  function* (input: {
    readonly autoCompactWindow: string;
    readonly launchArgSettings: { readonly env?: Record<string, string> } | undefined;
    readonly homePath: string;
    readonly accountConfigFile: string;
    readonly environment: NodeJS.ProcessEnv;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const settingsFile = path.join(input.homePath, "settings.json");
    const fileEnv = yield* fileSystem.readFileString(settingsFile).pipe(
      Effect.flatMap(decodeEnvSettings),
      Effect.map((settings) => settings.env),
      Effect.orElseSucceed(() => undefined),
    );
    const setting = yield* resolveClaudeCompactSetting({
      autoCompactWindow: input.autoCompactWindow,
      managedSettings: yield* readClaudeManagedSettings(input.homePath),
      launchArgSettings: input.launchArgSettings,
      settingsFiles: [settingsFile],
      accountConfigFile: input.accountConfigFile,
      resolveEnv: (name) =>
        Effect.succeed(
          claudeSettingsEnvValue(input.launchArgSettings?.env, name) ??
            claudeSettingsEnvValue(fileEnv, name) ??
            input.environment[name],
        ),
      model: null,
    });
    const result: ServerClaudeCompaction =
      setting.kind === "tokens"
        ? { kind: "tokens", at: setting.window - CLAUDE_AUTO_COMPACT_RESERVE_TOKENS }
        : setting.kind === "unset"
          ? { kind: "default" }
          : { kind: setting.kind === "auto" ? "claude" : setting.kind };
    return result;
  },
);
