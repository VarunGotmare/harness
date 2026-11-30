// `--test-build` bakes __VZN_DESKTOP_TEST_BUILD__ (vite.config.ts), writes `vznTestBuild` into
// package.json and sets bundle id com.pxlvzn.vzn.test. A packaged app starts only if all three
// agree, so a broken test build can never fall back to VZN's data, profile or t3code:// scheme.
declare const __VZN_DESKTOP_TEST_BUILD__: boolean | undefined;

export const BAKED_DESKTOP_TEST_BUILD: boolean =
  typeof __VZN_DESKTOP_TEST_BUILD__ !== "undefined" && __VZN_DESKTOP_TEST_BUILD__ === true;

const DESKTOP_TEST_BUILD_MARKER = "vznTestBuild";
const DESKTOP_TEST_BUNDLE_ID = "com.pxlvzn.vzn.test";

export type PackagedBuildIdentity =
  | { readonly _tag: "Verified"; readonly isTestBuild: boolean }
  | { readonly _tag: "Inconsistent"; readonly reason: string };

function readTestBuildMarker(raw: string): boolean | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    return (parsed as Record<string, unknown>)[DESKTOP_TEST_BUILD_MARKER] === true;
  } catch {
    return undefined;
  }
}

/** Reads `CFBundleIdentifier` from a macOS Info.plist (XML form, as electron-builder writes it). */
export function readMacBundleIdentifier(infoPlist: string): string | undefined {
  const match = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/u.exec(infoPlist);
  return match?.[1]?.trim() || undefined;
}

export function verifyPackagedBuildIdentity(input: {
  readonly isPackaged: boolean;
  readonly bakedTestBuild: boolean;
  /** The packaged package.json, or undefined when it could not be read. */
  readonly packageJson: string | undefined;
  /** macOS only: the app's Info.plist, or undefined when it could not be read. */
  readonly macInfoPlist?: string | undefined;
  readonly platform: NodeJS.Platform;
}): PackagedBuildIdentity {
  // Unpackaged (dev) runs never act as a test build; see DesktopEnvironment.
  if (!input.isPackaged) return { _tag: "Verified", isTestBuild: false };

  if (input.packageJson === undefined) {
    return { _tag: "Inconsistent", reason: "The app's package.json could not be read." };
  }
  const marker = readTestBuildMarker(input.packageJson);
  if (marker === undefined) {
    return { _tag: "Inconsistent", reason: "The app's package.json could not be parsed." };
  }
  if (marker !== input.bakedTestBuild) {
    return {
      _tag: "Inconsistent",
      reason: `package.json says ${marker ? "test build" : "release"}, the app bundle says ${
        input.bakedTestBuild ? "test build" : "release"
      }.`,
    };
  }

  if (input.platform === "darwin") {
    const bundleId =
      input.macInfoPlist === undefined ? undefined : readMacBundleIdentifier(input.macInfoPlist);
    if (bundleId === undefined) {
      return { _tag: "Inconsistent", reason: "The app's bundle id could not be read." };
    }
    const bundleIsTest = bundleId === DESKTOP_TEST_BUNDLE_ID;
    if (bundleIsTest !== input.bakedTestBuild) {
      return {
        _tag: "Inconsistent",
        reason: `Bundle id ${bundleId} does not match a ${
          input.bakedTestBuild ? "test build" : "release"
        }.`,
      };
    }
  }

  return { _tag: "Verified", isTestBuild: input.bakedTestBuild };
}
