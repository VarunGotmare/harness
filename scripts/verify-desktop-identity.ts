// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Usage: node scripts/verify-desktop-identity.ts <VZN.app | *-unpacked dir> [--test-build]
//
// Runs the check a packaged app makes at startup on a built artifact. Since PR #29 an app that
// cannot verify its identity quits before the updater runs, so a release that misread its own
// Info.plist or app.asar/package.json would leave every auto-updated install unable to update out.
import { extractFile } from "@electron/asar";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type PackagedBuildIdentity,
  verifyPackagedBuildIdentity,
} from "../apps/desktop/src/app/DesktopBuildIdentity.ts";

const readOrUndefined = (read: () => string) => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

/** Reads the files main.ts reads, from a `.app` bundle or an unpacked Windows/Linux folder. */
export function verifyPackagedAppIdentity(input: {
  readonly appPath: string;
  readonly expectTestBuild: boolean;
}): PackagedBuildIdentity {
  const isMacBundle = input.appPath.replace(/[/\\]+$/u, "").endsWith(".app");
  const resources = isMacBundle
    ? NodePath.join(input.appPath, "Contents", "Resources")
    : NodePath.join(input.appPath, "resources");
  return verifyPackagedBuildIdentity({
    isPackaged: true,
    bakedTestBuild: input.expectTestBuild,
    packageJson: readOrUndefined(() =>
      extractFile(NodePath.join(resources, "app.asar"), "package.json").toString("utf8"),
    ),
    macInfoPlist: isMacBundle
      ? readOrUndefined(() =>
          NodeFS.readFileSync(NodePath.join(input.appPath, "Contents", "Info.plist"), "utf8"),
        )
      : undefined,
    platform: isMacBundle ? "darwin" : "win32",
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const appPath = args.find((arg) => !arg.startsWith("--"));
  const expectTestBuild = args.includes("--test-build");
  if (appPath === undefined) {
    console.error(
      "Usage: node scripts/verify-desktop-identity.ts <VZN.app | *-unpacked dir> [--test-build]",
    );
    process.exit(1);
  }
  const identity = verifyPackagedAppIdentity({ appPath, expectTestBuild });
  const kind = expectTestBuild ? "test build" : "release";
  if (identity._tag !== "Verified" || identity.isTestBuild !== expectTestBuild) {
    const reason = identity._tag === "Verified" ? "wrong build kind" : identity.reason;
    console.error(`${appPath} would quit at startup as a ${kind}: ${reason}`);
    process.exit(1);
  }
  console.log(`${appPath} verifies as a ${kind}.`);
}
