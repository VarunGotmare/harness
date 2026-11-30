// @effect-diagnostics nodeBuiltinImport:off - Pure path logic tested with Node posix paths.
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { isInsideLiveHome } from "./liveHome.ts";

const posix = NodePath.posix;
const check = (
  candidate: string,
  platform: NodeJS.Platform,
  links: Record<string, string> = {},
  existing: ReadonlyArray<string> = ["/", "/Users", "/Users/al", "/Users/al/.vzn", "/Users/al/.t3"],
) =>
  isInsideLiveHome({
    candidate,
    homeDirectory: "/Users/al",
    platform,
    path: posix,
    realPath: (path) => links[path] ?? (existing.includes(path) ? path : undefined),
  });

describe("isInsideLiveHome", () => {
  it.each(["/Users/al/.vzn", "/Users/al/.vzn/", "/Users/al/.vzn/dev", "/Users/al/.t3/userdata"])(
    "refuses %s",
    (candidate) => expect(check(candidate, "linux")).toBeDefined(),
  );

  it.each(["/Users/al/.vzn-dev", "/Users/al/.vzn-test", "/Users/al/.t3code", "/tmp/home"])(
    "allows %s",
    (candidate) => expect(check(candidate, "darwin")).toBeUndefined(),
  );

  it("folds case on macOS and Windows only", () => {
    expect(check("/Users/al/.VZN", "darwin")).toBe("/Users/al/.vzn");
    expect(check("/users/AL/.Vzn/dev", "win32")).toBe("/Users/al/.vzn");
    expect(check("/Users/al/.VZN", "linux")).toBeUndefined();
  });

  it("follows a symlink to a live home, even to a child that does not exist yet", () => {
    const links = { "/tmp/alias": "/Users/al/.vzn" };
    expect(check("/tmp/alias", "linux", links)).toBe("/Users/al/.vzn");
    expect(check("/tmp/alias/new/dir", "linux", links)).toBe("/Users/al/.vzn");
  });

  it("sees through the macOS data volume firmlink", () => {
    expect(check("/System/Volumes/Data/Users/al/.vzn", "darwin")).toBe("/Users/al/.vzn");
    expect(check("/System/Volumes/Data/Users/al/.vzn-dev", "darwin")).toBeUndefined();
  });

  it("matches a live home that is itself a symlink", () => {
    const links = { "/Users/al/.vzn": "/Volumes/big/vzn" };
    expect(check("/Volumes/big/vzn/userdata", "linux", links)).toBe("/Users/al/.vzn");
  });
});
