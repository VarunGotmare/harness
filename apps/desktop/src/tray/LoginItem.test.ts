// @effect-diagnostics nodeBuiltinImport:off - Reads the Windows installer script as plain text.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import {
  LOGIN_HIDDEN_ARG,
  launchedFromLoginItem,
  loginItemQueryFor,
  loginItemSettingsFor,
  openAtLoginShown,
  openAtLoginSupported,
  osReportsOpenAtLogin,
  shouldManageLoginItem,
  type LoginItemTarget,
} from "./LoginItem.ts";

const packagedMac: LoginItemTarget = {
  platform: "darwin",
  isPackaged: true,
  isDevelopment: false,
  execPath: "/Applications/VZN.app/Contents/MacOS/VZN",
};

describe("loginItemSettingsFor", () => {
  it("never registers a login item from a development or unpackaged build", () => {
    expect(loginItemSettingsFor({ ...packagedMac, isPackaged: false }, true)).toBeNull();
    expect(loginItemSettingsFor({ ...packagedMac, isDevelopment: true }, true)).toBeNull();
    expect(
      loginItemSettingsFor({ ...packagedMac, platform: "win32", isPackaged: false }, true),
    ).toBeNull();
    expect(openAtLoginSupported({ ...packagedMac, isPackaged: false })).toBe(false);
  });

  it("registers on macOS and passes the hidden flag on Windows", () => {
    expect(loginItemSettingsFor(packagedMac, true)).toEqual({
      openAtLogin: true,
    });
    expect(loginItemSettingsFor(packagedMac, false)).toEqual({
      openAtLogin: false,
    });
    expect(
      loginItemSettingsFor({ ...packagedMac, platform: "win32", execPath: "C:\\VZN.exe" }, true),
    ).toEqual({
      openAtLogin: true,
      path: "C:\\VZN.exe",
      args: [LOGIN_HIDDEN_ARG],
    });
  });

  it("has no login item on Linux", () => {
    expect(loginItemSettingsFor({ ...packagedMac, platform: "linux" }, true)).toBeNull();
  });
});

describe("launchedFromLoginItem", () => {
  it("reads the macOS login flag and the Windows argument", () => {
    expect(launchedFromLoginItem({ target: packagedMac, argv: [], wasOpenedAtLogin: true })).toBe(
      true,
    );
    expect(launchedFromLoginItem({ target: packagedMac, argv: [], wasOpenedAtLogin: false })).toBe(
      false,
    );
    const windows = { ...packagedMac, platform: "win32" as const };
    expect(
      launchedFromLoginItem({
        target: windows,
        argv: ["VZN.exe", LOGIN_HIDDEN_ARG],
        wasOpenedAtLogin: false,
      }),
    ).toBe(true);
    expect(
      launchedFromLoginItem({ target: windows, argv: ["VZN.exe"], wasOpenedAtLogin: true }),
    ).toBe(false);
  });

  it("never starts a development build hidden", () => {
    expect(
      launchedFromLoginItem({
        target: { ...packagedMac, isDevelopment: true },
        argv: [LOGIN_HIDDEN_ARG],
        wasOpenedAtLogin: true,
      }),
    ).toBe(false);
  });
});

describe("shouldManageLoginItem", () => {
  it("manages the login item only for packaged macOS and Windows builds", () => {
    expect(shouldManageLoginItem(packagedMac)).toBe(true);
    expect(shouldManageLoginItem({ ...packagedMac, platform: "win32" })).toBe(true);
    expect(shouldManageLoginItem({ ...packagedMac, platform: "linux" })).toBe(false);
    expect(shouldManageLoginItem({ ...packagedMac, isPackaged: false })).toBe(false);
    expect(shouldManageLoginItem({ ...packagedMac, isDevelopment: true })).toBe(false);
  });

  // TODO(#29): add isTestBuild to LoginItemTarget, return false for it in shouldManageLoginItem,
  // then un-skip this test.
  // quarantine: #29 needs environment.isTestBuild from PR #29 (dev-copy-setup), not yet on main.
  it.skip("never registers a login item from a test build (needs isTestBuild from #29)", () => {});
});

describe("open at login reads the OS, not the stored setting", () => {
  it("shows what the OS reports, and off where it cannot be managed", () => {
    expect(openAtLoginShown(packagedMac, true)).toBe(true);
    expect(openAtLoginShown(packagedMac, false)).toBe(false);
    // Unreadable OS state is shown as off, never assumed on.
    expect(openAtLoginShown(packagedMac, null)).toBe(false);
    expect(openAtLoginShown({ ...packagedMac, isDevelopment: true }, true)).toBe(false);
  });

  it("queries the same Windows entry it writes", () => {
    const windows = { ...packagedMac, platform: "win32" as const, execPath: "C:\\VZN.exe" };
    expect(loginItemQueryFor(windows)).toEqual({ path: "C:\\VZN.exe", args: [LOGIN_HIDDEN_ARG] });
    expect(loginItemQueryFor(packagedMac)).toEqual({});
    expect(loginItemQueryFor({ ...packagedMac, platform: "linux" })).toBeNull();
  });

  it("treats a login item disabled in Task Manager as off on Windows", () => {
    expect(
      osReportsOpenAtLogin("win32", { openAtLogin: true, executableWillLaunchAtLogin: false }),
    ).toBe(false);
    expect(osReportsOpenAtLogin("win32", { openAtLogin: true })).toBe(true);
    expect(osReportsOpenAtLogin("darwin", { openAtLogin: false })).toBe(false);
    expect(osReportsOpenAtLogin("darwin", { openAtLogin: true })).toBe(true);
  });
});

describe("Windows uninstaller", () => {
  it("removes the Run value Electron writes, named after the appId, unless updating", () => {
    const nsh = NodeFS.readFileSync(
      new URL("../../resources/installer.nsh", import.meta.url),
      "utf8",
    );
    const macro = nsh.slice(nsh.indexOf("!macro customUnInstall"));
    expect(macro).toContain("${ifNot} ${isUpdated}");
    expect(macro).toContain(
      'DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${APP_ID}"',
    );
    expect(macro).toContain(
      'DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run" "${APP_ID}"',
    );
  });
});
