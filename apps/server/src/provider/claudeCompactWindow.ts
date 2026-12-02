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

const validWindow = (value: unknown) => {
  const selected = Option.getOrUndefined(decodeWindow(value));
  return typeof selected === "number" && selected >= 100_000 && selected <= 1_000_000
    ? selected
    : undefined;
};

function settingFrom(settings: unknown, model: string | null): ClaudeCompactSetting | undefined {
  if (typeof settings !== "object" || settings === null) return undefined;
  const models = Reflect.get(settings, "modelSettings");
  if (typeof models === "object" && models !== null) {
    const entries =
      model === null ? Object.values(models) : [(models as Record<string, unknown>)[model]];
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
 * Reads the setting Claude would follow on its own, in its precedence order. `model` null asks for
 * any model, where a per-model value answers "perModel".
 */
export const resolveClaudeCompactSetting = Effect.fn("resolveClaudeCompactSetting")(
  function* (input: {
    readonly autoCompactWindow: string;
    readonly launchArgSettings: unknown;
    readonly settingsFiles: ReadonlyArray<string>;
    readonly resolveEnv: (name: string) => Effect.Effect<string | undefined>;
    readonly model: string | null;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    // With auto-compaction off Claude never compacts, so there is no threshold to report.
    for (const name of ["DISABLE_COMPACT", "DISABLE_AUTO_COMPACT"]) {
      if (isClaudeEnvTruthy(yield* input.resolveEnv(name))) return { kind: "off" } as const;
    }
    const layers: Array<unknown> = [input.launchArgSettings];
    for (const settingsFile of input.settingsFiles) {
      layers.push(
        yield* fileSystem.readFileString(settingsFile).pipe(
          Effect.flatMap(decodeCompactSettings),
          Effect.orElseSucceed(() => undefined),
        ),
      );
    }
    for (const layer of layers) {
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
    const envValue = yield* input.resolveEnv("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
    const envWindow = envValue === undefined ? undefined : validWindow(Number(envValue));
    if (envWindow !== undefined) return { kind: "tokens", window: envWindow } as const;
    for (const layer of layers) {
      const setting = settingFrom(layer, input.model);
      if (setting !== undefined) return setting;
    }
    return { kind: "unset" } as const;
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
    readonly settingsFile: string;
    readonly environment: NodeJS.ProcessEnv;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const fileEnv = yield* fileSystem.readFileString(input.settingsFile).pipe(
      Effect.flatMap(decodeEnvSettings),
      Effect.map((settings) => settings.env),
      Effect.orElseSucceed(() => undefined),
    );
    const setting = yield* resolveClaudeCompactSetting({
      autoCompactWindow: input.autoCompactWindow,
      launchArgSettings: input.launchArgSettings,
      settingsFiles: [input.settingsFile],
      resolveEnv: (name) => {
        const fromFile = fileEnv?.[name];
        return Effect.succeed(
          input.launchArgSettings?.env?.[name] ??
            (typeof fromFile === "string" ? fromFile : input.environment[name]),
        );
      },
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
