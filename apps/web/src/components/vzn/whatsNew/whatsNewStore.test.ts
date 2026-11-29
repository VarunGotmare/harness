import { describe, expect, it } from "vite-plus/test";

import type { WhatsNewRelease } from "./releases";
import { compareVersions, releasesBetween } from "./whatsNewStore";

const release = (version: string): WhatsNewRelease => ({ version, steps: [] });
const RELEASES = [release("0.3.8"), release("0.4.0"), release("0.4.2"), release("0.5.0")];

describe("releasesBetween", () => {
  it("lists every release skipped since the last one seen, newest first", () => {
    expect(releasesBetween("0.3.6", "0.4.2", RELEASES).map((r) => r.version)).toEqual([
      "0.4.2",
      "0.4.0",
      "0.3.8",
    ]);
  });

  it("shows nothing once the running version was seen", () => {
    expect(releasesBetween("0.4.2", "0.4.2", RELEASES)).toEqual([]);
  });
});

describe("compareVersions", () => {
  it("compares numerically, ignoring prerelease tags", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("0.4.0-beta.1", "0.4.0")).toBe(0);
  });
});
