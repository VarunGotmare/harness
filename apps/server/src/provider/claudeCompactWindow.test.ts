import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  CLAUDE_DEFAULT_COMPACT_WINDOW,
  claudeCompactWindow,
  parseClaudeCompactWindowEnv,
  readClaudeManagedSettings,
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
      readonly account?: string;
      readonly legacyAccount?: string;
      readonly environment?: NodeJS.ProcessEnv;
    } = {},
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-compact-" });
      const settingsFile = path.join(home, "settings.json");
      if (contents !== undefined) yield* fileSystem.writeFileString(settingsFile, contents);
      const accountConfigFile = path.join(home, ".claude.json");
      if (input.account !== undefined) {
        yield* fileSystem.writeFileString(accountConfigFile, input.account);
      }
      if (input.legacyAccount !== undefined) {
        yield* fileSystem.writeFileString(path.join(home, ".config.json"), input.legacyAccount);
      }
      return yield* readServerClaudeCompaction({
        autoCompactWindow: input.provider ?? "",
        launchArgSettings: input.launch,
        homePath: home,
        accountConfigFile,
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

  it.effect("reads auto-compaction turned off in .claude.json, which any setting outranks", () =>
    Effect.gen(function* () {
      const account = '{"autoCompactEnabled":false}';
      assert.deepEqual(yield* read(undefined, { account }), { kind: "off" });
      assert.deepEqual(yield* read('{"autoCompactEnabled":true}', { account }), {
        kind: "default",
      });
      assert.deepEqual(yield* read(undefined, { account: "{" }), { kind: "default" });
    }),
  );

  it.effect("caps a window key above 1M and ignores one under 100K, as Claude does", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* read('{"autoCompactWindow":2000000}'), {
        kind: "tokens",
        at: 967_000,
      });
      assert.deepEqual(yield* read('{"autoCompactWindow":50000}'), { kind: "default" });
    }),
  );

  it.each([
    ["400000", 400_000],
    ["50000", 100_000],
    ["2000000", 1_000_000],
    ["400k", 400_000],
    [" 400K ", 400_000],
    ["0.5m", 500_000],
    ["4e5", 400_000],
    ["400,000", 400_000],
    ["400_000", 400_000],
    ["400000 tokens", 400_000],
    ["lots", undefined],
    ["0", undefined],
    ["-1", undefined],
    ["", undefined],
  ] as const)("reads CLAUDE_CODE_AUTO_COMPACT_WINDOW=%s", (value, expected) => {
    assert.strictEqual(parseClaudeCompactWindowEnv(value), expected);
  });

  it.effect("leaves a variable it cannot read to Claude", () =>
    Effect.gen(function* () {
      const environment = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "lots" };
      assert.deepEqual(yield* read(undefined, { environment }), { kind: "claude" });
      // Claude moves on to the settings files.
      assert.deepEqual(yield* read('{"autoCompactWindow":300000}', { environment }), {
        kind: "tokens",
        at: 267_000,
      });
    }),
  );

  it.effect("reads unquoted env values in every source", () =>
    Effect.gen(function* () {
      for (const [env, expected] of [
        [{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: 400_000 }, { kind: "tokens", at: 367_000 }],
        [{ DISABLE_AUTO_COMPACT: 1 }, { kind: "off" }],
        [{ DISABLE_AUTO_COMPACT: true }, { kind: "off" }],
        [{ DISABLE_COMPACT: false }, { kind: "default" }],
        [{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: null, DISABLE_COMPACT: {} }, { kind: "default" }],
        [{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: [400_000] }, { kind: "tokens", at: 367_000 }],
        [{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: [400_000, 1] }, { kind: "tokens", at: 367_000 }],
        [{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: [] }, { kind: "default" }],
        [{ DISABLE_AUTO_COMPACT: [1] }, { kind: "off" }],
        [{ DISABLE_AUTO_COMPACT: [[true]] }, { kind: "off" }],
        [{ DISABLE_AUTO_COMPACT: [1, 1] }, { kind: "default" }],
        [null, { kind: "default" }],
        ["text", { kind: "default" }],
        [[], { kind: "default" }],
      ] as const) {
        assert.deepEqual(yield* read(JSON.stringify({ env })), expected);
        assert.deepEqual(yield* read(undefined, { launch: { env } }), expected);
        const setting = yield* resolveModel({}, "claude-opus-5-5", { env } as never);
        assert.strictEqual(setting.kind, expected.kind === "default" ? "unset" : expected.kind);
      }
    }),
  );

  const REPORTED_MODELS = [
    { value: "default", resolvedModel: "claude-opus-5-5" },
    { value: "opus", resolvedModel: "claude-opus-5-5" },
    { value: "fable", resolvedModel: "claude-fable-5-2" },
    { value: "sonnet", resolvedModel: "claude-sonnet-5-5" },
    { value: "haiku", resolvedModel: "claude-haiku-5-5" },
  ];

  const resolveModel = (
    models: Record<string, unknown>,
    model: string,
    managedSettings?: Parameters<typeof resolveClaudeCompactSetting>[0]["managedSettings"],
    reportedModels: Parameters<
      typeof resolveClaudeCompactSetting
    >[0]["reportedModels"] = REPORTED_MODELS,
    environment: NodeJS.ProcessEnv = {},
  ) =>
    resolveClaudeCompactSetting({
      autoCompactWindow: "",
      managedSettings,
      launchArgSettings: { modelSettings: models },
      settingsFiles: [],
      accountConfigFile: "",
      homePath: "",
      resolveEnv: (name) => Effect.succeed(environment[name]),
      model,
      reportedModels,
    }).pipe(Effect.provide(NodeServices.layer));

  it.effect.each([
    ["claude-opus-5-5", "claude-opus-5-5[1m]"],
    ["claude-opus-5-5[1m]", "claude-opus-5-5"],
    ["claude-opus-5-5-20261101", "claude-opus-5-5"],
    ["us.anthropic.claude-opus-5-5-20261101-v1:0", "claude-opus-5-5[1m]"],
    ["anthropic.claude-opus-5-5-v1", "claude-opus-5-5"],
    ["claude-opus-5-5@20261101", "claude-opus-5-5"],
    ["claude-opus-5-5@default", "claude-opus-5-5"],
    ["claude-opus-5.5", "claude-opus-5-5"],
    ["opus", "claude-opus-5-5"],
    ["opusplan", "claude-sonnet-5-5"],
    ["opus[1m]", "claude-opus-5-5"],
    ["claude-opus-4-0", "claude-opus-4-20250514"],
    ["claude-opus-5-5", "eu.anthropic.claude-opus-5-5-20261101-v1:0"],
  ] as const)("matches the model key %s to %s", ([key, model]) =>
    Effect.gen(function* () {
      const entry = { autoCompactWindow: 300_000 };
      assert.deepEqual(yield* resolveModel({ [key]: entry }, model), tokens(300_000));
      assert.deepEqual(yield* resolveModel({ [key]: entry }, "claude-haiku-4-5"), {
        kind: "unset",
      });
    }),
  );

  it.effect("applies a short name only to the model it currently means", () =>
    Effect.gen(function* () {
      const entry = { autoCompactWindow: 150_000 };
      for (const [key, model] of [
        ["opusplan", "claude-sonnet-5"],
        ["sonnet", "claude-sonnet-5"],
        ["opus", "claude-opus-5"],
        ["fable", "claude-fable-5"],
        ["best", "claude-opus-5"],
      ] as const) {
        assert.deepEqual(yield* resolveModel({ [key]: entry }, model), { kind: "unset" });
      }
      // The user's own mapping moves the name.
      const environment = { ANTHROPIC_DEFAULT_SONNET_MODEL: "us.anthropic.claude-sonnet-5-v1:0" };
      const mapped = (model: string) =>
        resolveModel({ opusplan: entry }, model, undefined, REPORTED_MODELS, environment);
      assert.deepEqual(yield* mapped("claude-sonnet-5"), tokens(150_000));
      assert.deepEqual(yield* mapped("claude-sonnet-5-5"), { kind: "unset" });
      // Without Claude's model list, whether it names this model is left to Claude.
      const unknown = (model: string) => resolveModel({ opus: entry }, model, undefined, []);
      assert.deepEqual(yield* unknown("claude-opus-5"), { kind: "auto" });
      assert.deepEqual(yield* unknown("claude-sonnet-5"), { kind: "unset" });
    }),
  );

  it.effect("takes the first matching name in the file", () =>
    Effect.gen(function* () {
      const opus = { autoCompactWindow: 160_000 };
      const other = { autoCompactWindow: 180_000 };
      const resolve = (models: Record<string, unknown>) => resolveModel(models, "claude-opus-5-5");
      assert.deepEqual(yield* resolve({ best: other, opus }), { kind: "auto" });
      assert.deepEqual(yield* resolve({ opus, best: other }), tokens(160_000));
      assert.deepEqual(yield* resolve({ opus, "claude-opus-5-5[1m]": other }), tokens(160_000));
      assert.deepEqual(yield* resolve({ "claude-opus-5-5[1m]": other, opus }), tokens(180_000));
      assert.deepEqual(yield* resolve({ opus, "claude-opus-5-5": other }), tokens(180_000));
      assert.deepEqual(yield* resolve({ opus: {}, "claude-opus-5-5[1m]": other }), tokens(180_000));
    }),
  );

  it.effect("ignores the server's settings where Claude does", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-compact-" });
      yield* fileSystem.writeFileString(
        path.join(home, "remote-settings.json"),
        '{"autoCompactEnabled":false}',
      );
      const gateway = { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" };
      for (const [environment, ignored] of [
        [{}, false],
        [{ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }, false],
        [{ ANTHROPIC_BASE_URL: "https://api.anthropic.com" }, false],
        [{ ...gateway, _CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL: "1" }, false],
        [{ CLAUDE_CODE_USE_BEDROCK: "0" }, false],
        [gateway, true],
        [{ ...gateway, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }, true],
        [{ CLAUDE_CODE_USE_BEDROCK: "1" }, true],
        [{ CLAUDE_CODE_USE_VERTEX: "1" }, true],
      ] as ReadonlyArray<readonly [NodeJS.ProcessEnv, boolean]>) {
        const settings = yield* readClaudeManagedSettings(home, (name) =>
          Effect.succeed(environment[name]),
        );
        assert.strictEqual(settings?.autoCompactEnabled === false, !ignored);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reads only auto-compaction from a .config.json, which replaces .claude.json", () =>
    Effect.gen(function* () {
      const off = '{"autoCompactEnabled":false}';
      const on = '{"autoCompactEnabled":true}';
      assert.deepEqual(yield* read(undefined, { legacyAccount: off }), { kind: "off" });
      assert.deepEqual(yield* read(undefined, { legacyAccount: off, account: on }), {
        kind: "off",
      });
      assert.deepEqual(yield* read(undefined, { legacyAccount: "{}", account: off }), {
        kind: "default",
      });
      assert.deepEqual(yield* read(undefined, { legacyAccount: "", account: off }), {
        kind: "off",
      });
      assert.deepEqual(yield* read(on, { legacyAccount: off }), { kind: "default" });
      assert.deepEqual(yield* read(undefined, { legacyAccount: "nope" }), { kind: "default" });
      assert.deepEqual(yield* read(undefined, { legacyAccount: '{"autoCompactWindow":300000}' }), {
        kind: "default",
      });
    }),
  );

  it.effect("prefers a model's own key, and leaves a key it cannot place to Claude", () =>
    Effect.gen(function* () {
      assert.deepEqual(
        yield* resolveModel(
          {
            opus: { autoCompactWindow: 200_000 },
            "claude-opus-5-5[1m]": { autoCompactWindow: 300_000 },
            "claude-opus-5-5": { autoCompactWindow: 400_000 },
          },
          "claude-opus-5-5[1m]",
        ),
        tokens(400_000),
      );
      const best = { best: { autoCompactWindow: 300_000 } };
      assert.deepEqual(yield* resolveModel(best, "claude-opus-5-5"), { kind: "auto" });
      assert.deepEqual(yield* resolveModel(best, "claude-sonnet-5-5"), { kind: "unset" });
    }),
  );

  it.effect("ranks an organization's managed settings first", () =>
    Effect.gen(function* () {
      const models = { "claude-opus-5-5": { autoCompactWindow: 300_000 } };
      const resolve = (managed: Parameters<typeof resolveModel>[2]) =>
        resolveModel(models, "claude-opus-5-5", managed);
      assert.deepEqual(yield* resolve({ autoCompactWindow: 400_000 }), tokens(400_000));
      assert.deepEqual(yield* resolve({ autoCompactEnabled: false }), { kind: "off" });
      assert.deepEqual(
        yield* resolve({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "500k" } }),
        tokens(500_000),
      );
    }),
  );

  it.effect("reads the managed settings the server sent, and survives a broken copy", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-compact-" });
      const remote = path.join(home, "remote-settings.json");
      yield* fileSystem.writeFileString(remote, '{"autoCompactWindow":400000}');
      assert.strictEqual(
        (yield* readClaudeManagedSettings(home, () => Effect.undefined))?.autoCompactWindow,
        400_000,
      );
      yield* fileSystem.writeFileString(remote, "{");
      assert.notStrictEqual(
        (yield* readClaudeManagedSettings(home, () => Effect.undefined))?.autoCompactWindow,
        400_000,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells an explicit auto from nothing set", () =>
    Effect.gen(function* () {
      const resolve = (model: string) =>
        resolveModel({ "claude-opus-5-5": { autoCompactWindow: "auto" } }, model);
      assert.deepEqual(yield* resolve("claude-opus-5-5"), { kind: "auto" });
      assert.deepEqual(yield* resolve("claude-sonnet-5-5"), { kind: "unset" });
    }),
  );
});
