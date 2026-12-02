import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  CLAUDE_DEFAULT_COMPACT_WINDOW,
  claudeCompactWindow,
  readServerClaudeCompaction,
  resolveClaudeCompactSetting,
  type ClaudeCompactSetting,
} from "./claudeCompactWindow.ts";

const tokens = (window: number): ClaudeCompactSetting => ({ kind: "tokens", window });
const windows = (setting: ClaudeCompactSetting, points = {}) =>
  (["normal", "space", "delegated"] as const).map((kind) =>
    claudeCompactWindow(setting, kind, points),
  );

describe("claudeCompactWindow", () => {
  it("compacts every kind of thread at 600K by default", () => {
    assert.strictEqual(CLAUDE_DEFAULT_COMPACT_WINDOW, 633_000);
    assert.deepEqual(windows({ kind: "unset" }), ["633000", "633000", "633000"]);
  });

  it("follows the user's own setting, capped for main chats and delegated threads", () => {
    assert.deepEqual(windows(tokens(300_000)), ["300000", "300000", "300000"]);
    assert.deepEqual(windows(tokens(1_000_000)), ["1000000", "633000", "633000"]);
    assert.deepEqual(windows({ kind: "auto" }), ["", "633000", "633000"]);
  });

  it("leaves auto-compaction off, whatever the sliders say", () => {
    const points = {
      claudeCompactNormalAt: 300_000,
      claudeCompactSpaceAt: 300_000,
      claudeCompactDelegatedAt: 300_000,
    };
    assert.deepEqual(windows({ kind: "off" }, points), ["", "", ""]);
  });

  it("lets a moved slider win for its own kind of thread only", () => {
    for (const setting of [
      { kind: "unset" } as const,
      tokens(300_000),
      tokens(1_000_000),
      { kind: "auto" } as const,
    ]) {
      const untouched = windows(setting);
      assert.deepEqual(windows(setting, { claudeCompactNormalAt: 100_000 }), [
        "133000",
        untouched[1],
        untouched[2],
      ]);
      assert.deepEqual(
        windows(setting, { claudeCompactSpaceAt: 967_000, claudeCompactDelegatedAt: 250_000 }),
        [untouched[0], "1000000", "283000"],
      );
    }
  });
});

describe("Claude's own compaction settings", () => {
  const read = (
    contents: string | undefined,
    input: {
      readonly provider?: string;
      readonly launch?: Record<string, unknown>;
      readonly environment?: NodeJS.ProcessEnv;
    } = {},
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-compact-" });
      const settingsFile = path.join(home, "settings.json");
      if (contents !== undefined) yield* fileSystem.writeFileString(settingsFile, contents);
      return yield* readServerClaudeCompaction({
        autoCompactWindow: input.provider ?? "",
        launchArgSettings: input.launch,
        settingsFile,
        environment: input.environment ?? {},
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

  it.effect("tells settings what decides for an untouched slider", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* read(undefined), { kind: "default" });
      assert.deepEqual(yield* read('{"autoCompactWindow":1000000}'), {
        kind: "tokens",
        at: 967_000,
      });
      assert.deepEqual(yield* read('{"autoCompactWindow":500000}', { provider: "300000" }), {
        kind: "tokens",
        at: 267_000,
      });
      assert.deepEqual(yield* read('{"env":{"CLAUDE_CODE_AUTO_COMPACT_WINDOW":"400000"}}'), {
        kind: "tokens",
        at: 367_000,
      });
      assert.deepEqual(
        yield* read(undefined, { environment: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "400000" } }),
        { kind: "tokens", at: 367_000 },
      );
      assert.deepEqual(
        yield* read('{"modelSettings":{"claude-opus-5-5":{"autoCompactWindow":"auto"}}}'),
        { kind: "perModel" },
      );
      assert.deepEqual(yield* read('{"autoCompactEnabled":false}'), { kind: "off" });
      assert.deepEqual(
        yield* read('{"autoCompactEnabled":false}', { launch: { autoCompactEnabled: true } }),
        { kind: "default" },
      );
    }),
  );

  it.effect("tells an explicit auto from nothing set", () =>
    Effect.gen(function* () {
      const resolve = (model: string) =>
        resolveClaudeCompactSetting({
          autoCompactWindow: "",
          launchArgSettings: {
            modelSettings: { "claude-opus-5-5": { autoCompactWindow: "auto" } },
          },
          settingsFiles: [],
          resolveEnv: () => Effect.undefined,
          model,
        }).pipe(Effect.provide(NodeServices.layer));
      assert.deepEqual(yield* resolve("claude-opus-5-5"), { kind: "auto" });
      assert.deepEqual(yield* resolve("claude-sonnet-5-5"), { kind: "unset" });
    }),
  );
});
