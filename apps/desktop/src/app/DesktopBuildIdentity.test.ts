import { assert, describe, it } from "@effect/vitest";

import {
  BAKED_DESKTOP_TEST_BUILD,
  readMacBundleIdentifier,
  verifyPackagedBuildIdentity,
} from "./DesktopBuildIdentity.ts";

const plist = (bundleId: string) =>
  `<?xml version="1.0"?><plist><dict><key>CFBundleName</key><string>VZN</string>\n<key>CFBundleIdentifier</key>\n\t<string>${bundleId}</string></dict></plist>`;
const releasePackage = '{"name":"vzn","version":"0.5.1"}';
const testPackage = '{"name":"vzn-test","vznTestBuild":true}';

describe("DesktopBuildIdentity", () => {
  it("is not a test build when nothing baked the constant (tests, dev)", () => {
    assert.isFalse(BAKED_DESKTOP_TEST_BUILD);
  });

  it("reads the bundle id from an XML Info.plist", () => {
    assert.equal(readMacBundleIdentifier(plist("com.pxlvzn.vzn.test")), "com.pxlvzn.vzn.test");
    assert.isUndefined(readMacBundleIdentifier("<plist/>"));
  });

  it("verifies a release and a test build whose markers agree", () => {
    assert.deepEqual(
      verifyPackagedBuildIdentity({
        isPackaged: true,
        bakedTestBuild: false,
        packageJson: releasePackage,
        macInfoPlist: plist("com.pxlvzn.vzn"),
        platform: "darwin",
      }),
      { _tag: "Verified", isTestBuild: false },
    );
    assert.deepEqual(
      verifyPackagedBuildIdentity({
        isPackaged: true,
        bakedTestBuild: true,
        packageJson: testPackage,
        macInfoPlist: plist("com.pxlvzn.vzn.test"),
        platform: "darwin",
      }),
      { _tag: "Verified", isTestBuild: true },
    );
    assert.deepEqual(
      verifyPackagedBuildIdentity({
        isPackaged: true,
        bakedTestBuild: true,
        packageJson: testPackage,
        platform: "linux",
      }),
      { _tag: "Verified", isTestBuild: true },
    );
  });

  it("never treats an unpackaged run as a test build", () => {
    assert.deepEqual(
      verifyPackagedBuildIdentity({
        isPackaged: false,
        bakedTestBuild: true,
        packageJson: undefined,
        platform: "darwin",
      }),
      { _tag: "Verified", isTestBuild: false },
    );
  });

  it.each([
    {
      name: "unreadable package.json in a test build",
      bakedTestBuild: true,
      packageJson: undefined,
      bundleId: "com.pxlvzn.vzn.test",
    },
    {
      name: "unreadable package.json in a release",
      bakedTestBuild: false,
      packageJson: undefined,
      bundleId: "com.pxlvzn.vzn",
    },
    {
      name: "corrupt package.json",
      bakedTestBuild: true,
      packageJson: "{not json",
      bundleId: "com.pxlvzn.vzn.test",
    },
    {
      name: "test bundle without the package.json marker",
      bakedTestBuild: true,
      packageJson: releasePackage,
      bundleId: "com.pxlvzn.vzn.test",
    },
    {
      name: "marker in a release bundle",
      bakedTestBuild: false,
      packageJson: testPackage,
      bundleId: "com.pxlvzn.vzn",
    },
    {
      name: "test build carrying the release bundle id",
      bakedTestBuild: true,
      packageJson: testPackage,
      bundleId: "com.pxlvzn.vzn",
    },
    {
      name: "release carrying the test bundle id",
      bakedTestBuild: false,
      packageJson: releasePackage,
      bundleId: "com.pxlvzn.vzn.test",
    },
    {
      name: "unreadable Info.plist",
      bakedTestBuild: true,
      packageJson: testPackage,
      bundleId: undefined,
    },
  ])("refuses to start on $name", ({ bakedTestBuild, packageJson, bundleId }) => {
    const result = verifyPackagedBuildIdentity({
      isPackaged: true,
      bakedTestBuild,
      packageJson,
      macInfoPlist: bundleId === undefined ? undefined : plist(bundleId),
      platform: "darwin",
    });
    assert.equal(result._tag, "Inconsistent");
  });
});
