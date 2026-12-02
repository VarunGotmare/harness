import { describe, expect, it } from "vite-plus/test";

import {
  CLAUDE_COMPACT_POINTS,
  claudeCompactPointIndex,
  claudeCompactPointView,
} from "./claudeCompactPoints";

const tokens = (at: number, fromClaude = false) => ({ kind: "tokens" as const, at, fromClaude });

describe("claude compact points", () => {
  it("steps from 100K to Claude's largest point, with the default on a stop", () => {
    expect(CLAUDE_COMPACT_POINTS[0]).toBe(100_000);
    expect(CLAUDE_COMPACT_POINTS.slice(-2)).toEqual([950_000, 967_000]);
    expect(CLAUDE_COMPACT_POINTS).toContain(600_000);
    expect(new Set(CLAUDE_COMPACT_POINTS).size).toBe(CLAUDE_COMPACT_POINTS.length);
  });

  it("puts a value between stops on the nearest one", () => {
    expect(CLAUDE_COMPACT_POINTS[claudeCompactPointIndex(367_000)]).toBe(350_000);
    expect(CLAUDE_COMPACT_POINTS[claudeCompactPointIndex(67_000)]).toBe(100_000);
  });

  it.each([
    ["normal", null, [{ kind: "default" }], tokens(600_000)],
    ["normal", null, [], tokens(600_000)],
    ["normal", 300_000, [{ kind: "tokens", at: 967_000 }], tokens(300_000)],
    ["normal", null, [{ kind: "tokens", at: 967_000 }], tokens(967_000, true)],
    ["space", null, [{ kind: "tokens", at: 967_000 }], tokens(600_000)],
    ["delegated", null, [{ kind: "tokens", at: 167_000 }], tokens(167_000, true)],
    ["normal", null, [{ kind: "claude" }], { kind: "claude" }],
    ["space", null, [{ kind: "claude" }], tokens(600_000)],
    ["normal", null, [{ kind: "perModel" }], { kind: "perModel" }],
    ["normal", 300_000, [{ kind: "perModel" }], tokens(300_000)],
    ["normal", null, [{ kind: "default" }, { kind: "tokens", at: 167_000 }], { kind: "differs" }],
    ["normal", 300_000, [{ kind: "off" }], { kind: "off" }],
    ["normal", 300_000, [{ kind: "off" }, { kind: "default" }], tokens(300_000)],
  ] as const)("shows %s set to %s with %j as %j", (thread, point, providers, expected) => {
    expect(claudeCompactPointView(thread, point, [...providers])).toEqual(expected);
  });
});
