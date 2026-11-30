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

      assert.equal(development.stateDir, "/Users/alice/.vzn/dev");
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
});
