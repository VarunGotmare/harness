#!/usr/bin/env node
// Runs the check a packaged app makes at startup on a built artifact. Since PR #29 an app that
// cannot verify its identity quits before its updater runs, so a release that misread its own
// Info.plist or app.asar/package.json would leave every auto-updated install unable to update out.
//
//   node scripts/verify-desktop-identity.ts <VZN.app | *-unpacked dir> [--test-build]
import { extractFile } from "@electron/asar";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { verifyPackagedBuildIdentity } from "../apps/desktop/src/app/DesktopBuildIdentity.ts";

export class PackagedIdentityError extends Schema.TaggedError<PackagedIdentityError>()(
  "PackagedIdentityError",
  { appPath: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.appPath} would quit at startup: ${this.reason}`;
  }
}

/** Reads what main.ts reads, from a `.app` bundle or an unpacked Windows or Linux folder. */
export const readPackagedAppIdentity = Effect.fn("desktopIdentity.read")(function* (input: {
  readonly appPath: string;
  readonly expectTestBuild: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isMacBundle = input.appPath.replace(/[/\\]+$/u, "").endsWith(".app");
  const resources = isMacBundle
    ? path.join(input.appPath, "Contents", "Resources")
    : path.join(input.appPath, "resources");
  const packageJson = yield* Effect.try({
    try: () => extractFile(path.join(resources, "app.asar"), "package.json").toString("utf8"),
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));
  const macInfoPlist = isMacBundle
    ? yield* fs
        .readFileString(path.join(input.appPath, "Contents", "Info.plist"))
        .pipe(Effect.orElseSucceed(() => undefined))
    : undefined;
  return verifyPackagedBuildIdentity({
    isPackaged: true,
    bakedTestBuild: input.expectTestBuild,
    packageJson,
    macInfoPlist,
    platform: isMacBundle ? "darwin" : "win32",
  });
});

/** Fails unless the app would start as the expected kind of build. */
export const verifyPackagedAppIdentity = Effect.fn("desktopIdentity.verify")(function* (input: {
  readonly appPath: string;
  readonly expectTestBuild: boolean;
}) {
  const identity = yield* readPackagedAppIdentity(input);
  if (identity._tag !== "Verified") {
    return yield* new PackagedIdentityError({ appPath: input.appPath, reason: identity.reason });
  }
});

const verifyDesktopIdentityCli = Command.make(
  "verify-desktop-identity",
  {
    appPath: Argument.String("app").pipe(
      Argument.withDescription("A packaged VZN.app, or an electron-builder *-unpacked folder."),
    ),
    testBuild: Flag.Boolean("test-build").pipe(
      Flag.withDescription("Expect a test build instead of a release."),
      Flag.withDefault(false),
    ),
  },
  ({ appPath, testBuild }) =>
    verifyPackagedAppIdentity({ appPath, expectTestBuild: testBuild }).pipe(
      Effect.andThen(
        Console.log(`${appPath} verifies as a ${testBuild ? "test build" : "release"}.`),
      ),
    ),
).pipe(Command.withDescription("Check that a packaged desktop app would pass its startup check."));

if (import.meta.main) {
  Command.run(verifyDesktopIdentityCli, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
