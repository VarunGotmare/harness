import { describe, expect, it } from "vite-plus/test";

import {
  LOGIN_HIDDEN_ARG,
  launchedFromLoginItem,
  loginItemSettingsFor,
  openAtLoginSupported,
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
