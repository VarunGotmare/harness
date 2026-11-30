import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DesktopAppBrandingSchema } from "@t3tools/contracts";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const decodeBranding = Schema.decodeUnknownSync(DesktopAppBrandingSchema);

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/VZN.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/VZN.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      // Dev never defaults to the installed app's ~/.vzn.
      assert.equal(development.baseDir, "/Users/alice/.vzn-dev");
      assert.equal(development.stateDir, "/Users/alice/.vzn-dev/dev");
      assert.equal(production.stateDir, "/Users/alice/.vzn/userdata");
    }),
  );

  it.effect("gives a packaged test build its own home, name and app id", () =>
    Effect.gen(function* () {
      const test = yield* makeEnvironment({ isPackaged: true, isTestBuild: true });
      assert.isTrue(test.isTestBuild);
      assert.equal(test.baseDir, "/Users/alice/.vzn-test");
      assert.equal(test.stateDir, "/Users/alice/.vzn-test/userdata");
      assert.equal(test.displayName, "VZN (Test)");
      assert.equal(test.branding.stageLabel, "Test");
      assert.equal(test.appUserModelId, "com.pxlvzn.vzn.test");
      // The window IPC sends branding through this schema; a label it rejects never reaches the UI.
      assert.deepStrictEqual(decodeBranding(test.branding), test.branding);

      const release = yield* makeEnvironment({ isPackaged: true });
      assert.isFalse(release.isTestBuild);
      assert.equal(release.baseDir, "/Users/alice/.vzn");
      assert.notEqual(release.displayName, "VZN (Test)");

      // An explicit T3CODE_HOME still wins, as it does for every build.
      const explicit = yield* makeEnvironment(
        { isPackaged: true, isTestBuild: true },
        { T3CODE_HOME: "/tmp/elsewhere" },
      );
      assert.equal(explicit.baseDir, "/tmp/elsewhere");
    }),
  );

  it.effect("refuses a test or dev build whose T3CODE_HOME is the installed app's home", () =>
    Effect.gen(function* () {
      const refuse = (
        overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput>,
        env: Record<string, string | undefined>,
      ) =>
        Effect.flip(makeEnvironment(overrides, env)).pipe(
          Effect.map((error) =>
            assert.instanceOf(error, DesktopEnvironment.DesktopUnsafeHomeError),
          ),
        );
      const test = { isPackaged: true, isTestBuild: true };
      yield* refuse(test, { T3CODE_HOME: "/Users/alice/.vzn" });
      yield* refuse(test, { T3CODE_HOME: "/Users/alice/.vzn/userdata" });
      yield* refuse(test, { T3CODE_HOME: "/Users/alice/.t3" });
      yield* refuse(test, { T3CODE_HOME: "/Users/Alice/.VZN" });
      yield* refuse(test, { T3CODE_HOME: "/System/Volumes/Data/Users/alice/.vzn" });
      yield* refuse(
        { ...test, realPath: (p) => (p === "/tmp/alias" ? "/Users/alice/.vzn" : undefined) },
        { T3CODE_HOME: "/tmp/alias/sub" },
      );
      yield* refuse(
        {},
        {
          VITE_DEV_SERVER_URL: "http://localhost:5173",
          T3CODE_HOME: "/Users/alice/.vzn",
        },
      );

      // A release keeps its ~/.vzn, and a test build may use any separate home.
      const release = yield* makeEnvironment(
        { isPackaged: true },
        { T3CODE_HOME: "/Users/alice/.vzn" },
      );
      assert.equal(release.baseDir, "/Users/alice/.vzn");
      const separate = yield* makeEnvironment(test, { T3CODE_HOME: "/Users/alice/.vzn-test2" });
      assert.equal(separate.baseDir, "/Users/alice/.vzn-test2");
    }),
  );
});
