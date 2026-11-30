// @effect-diagnostics nodeBuiltinImport:off - Builds real app.asar fixtures on disk.
import { createPackage } from "@electron/asar";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { verifyPackagedAppIdentity } from "./verify-desktop-identity.ts";

const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-identity-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const plist = (bundleId: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key>\n<string>${bundleId}</string>\n</dict></plist>\n`;

let fixtureCount = 0;
async function fixture(input: {
  readonly mac: boolean;
  readonly packageJson: Record<string, unknown>;
  readonly bundleId?: string;
}) {
  const appPath = NodePath.join(root, `${String(fixtureCount++)}${input.mac ? "/VZN.app" : ""}`);
  const resources = input.mac
    ? NodePath.join(appPath, "Contents", "Resources")
    : NodePath.join(appPath, "resources");
  const source = NodePath.join(root, `src-${String(fixtureCount)}`);
  NodeFS.mkdirSync(source, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(source, "package.json"), JSON.stringify(input.packageJson));
  NodeFS.mkdirSync(resources, { recursive: true });
  await createPackage(source, NodePath.join(resources, "app.asar"));
  if (input.bundleId !== undefined) {
    NodeFS.writeFileSync(NodePath.join(appPath, "Contents", "Info.plist"), plist(input.bundleId));
  }
  return appPath;
}

describe("verifyPackagedAppIdentity", () => {
  it("verifies a Mac release bundle and refuses it as a test build", async () => {
    const appPath = await fixture({
      mac: true,
      packageJson: { name: "vzn" },
      bundleId: "com.pxlvzn.vzn",
    });
    expect(verifyPackagedAppIdentity({ appPath, expectTestBuild: false })).toEqual({
      _tag: "Verified",
      isTestBuild: false,
    });
    expect(verifyPackagedAppIdentity({ appPath, expectTestBuild: true })._tag).toBe("Inconsistent");
  });

  it("fails a release whose bundle says test build", async () => {
    const appPath = await fixture({
      mac: true,
      packageJson: { name: "vzn" },
      bundleId: "com.pxlvzn.vzn.test",
    });
    expect(verifyPackagedAppIdentity({ appPath, expectTestBuild: false })._tag).toBe(
      "Inconsistent",
    );
  });

  it("fails a Mac bundle without a readable Info.plist", async () => {
    const appPath = await fixture({ mac: true, packageJson: { name: "vzn" } });
    expect(verifyPackagedAppIdentity({ appPath, expectTestBuild: false })).toEqual({
      _tag: "Inconsistent",
      reason: "The app's bundle id could not be read.",
    });
  });

  it("reads the package.json marker from an unpacked Windows app", async () => {
    const release = await fixture({ mac: false, packageJson: { name: "vzn" } });
    const test = await fixture({ mac: false, packageJson: { name: "vzn", vznTestBuild: true } });
    expect(verifyPackagedAppIdentity({ appPath: release, expectTestBuild: false })._tag).toBe(
      "Verified",
    );
    expect(verifyPackagedAppIdentity({ appPath: test, expectTestBuild: false })._tag).toBe(
      "Inconsistent",
    );
    expect(verifyPackagedAppIdentity({ appPath: test, expectTestBuild: true })).toEqual({
      _tag: "Verified",
      isTestBuild: true,
    });
  });
});
