import { MessageId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import type { TurnDiffSummary } from "../../types";
import {
  deriveThreadReplay,
  filesTouchedThrough,
  formatReplayElapsed,
  linePatch,
} from "./threadReplay.logic";

const runA = RunId.make("run-a");
const runB = RunId.make("run-b");

function message(id: string, role: "user" | "assistant", runId: RunId, at: string): TimelineEntry {
  return {
    id,
    kind: "message",
    createdAt: at,
    message: {
      id: MessageId.make(id),
      role,
      text: `${role} ${id}`,
      runId,
      streaming: false,
      createdAt: at,
      updatedAt: at,
    },
  };
}

function work(
  id: string,
  runId: RunId,
  at: string,
  entry: { command?: string; changedFiles?: string[]; tone?: "tool" | "error" },
): TimelineEntry {
  return {
    id,
    kind: "work",
    createdAt: at,
    entry: { id, createdAt: at, runId, label: "Tool", tone: entry.tone ?? "tool", ...entry },
  };
}

const entries: TimelineEntry[] = [
  message("u1", "user", runA, "2026-11-29T10:00:00.000Z"),
  work("w1", runA, "2026-11-29T10:00:05.000Z", { command: "pnpm test" }),
  work("w2", runA, "2026-11-29T10:00:10.000Z", { changedFiles: ["src/a.ts"] }),
  message("a1", "assistant", runA, "2026-11-29T10:00:20.000Z"),
  message("u2", "user", runB, "2026-11-29T10:05:00.000Z"),
  work("w3", runB, "2026-11-29T10:05:30.000Z", { changedFiles: ["src/a.ts", "src/b.ts"] }),
  work("w4", runB, "2026-11-29T10:06:00.000Z", { tone: "error" }),
];

describe("deriveThreadReplay", () => {
  it("orders steps, groups them into turns and points each at its prompt", () => {
    const checkpoint = { runId: runB, files: [] } as unknown as TurnDiffSummary;
    const { steps, turns } = deriveThreadReplay({ entries, checkpoints: [checkpoint] });

    expect(steps.map((step) => step.kind)).toEqual([
      "prompt",
      "command",
      "edit",
      "reply",
      "prompt",
      "edit",
      "error",
    ]);
    expect(steps.map((step) => step.turn)).toEqual([1, 1, 1, 1, 2, 2, 2]);
    expect(
      turns.map(({ turn, firstStep, lastStep, userMessageId }) => ({
        turn,
        firstStep,
        lastStep,
        userMessageId,
      })),
    ).toEqual([
      { turn: 1, firstStep: 0, lastStep: 3, userMessageId: "u1" },
      { turn: 2, firstStep: 4, lastStep: 6, userMessageId: "u2" },
    ]);
    expect(turns[0]?.checkpoint).toBeNull();
    expect(turns[1]?.checkpoint).toBe(checkpoint);
    expect(steps[5]?.revealMessageId).toBe("u2");
    expect(steps[6]?.failed).toBe(true);
  });

  it("lists files touched so far, latest edit first", () => {
    const { steps } = deriveThreadReplay({ entries, checkpoints: [] });
    expect(filesTouchedThrough(steps, 1)).toEqual([]);
    expect(filesTouchedThrough(steps, 2)).toEqual([{ path: "src/a.ts", edits: 1, lastStep: 2 }]);
    expect(filesTouchedThrough(steps, 6)).toEqual([
      { path: "src/a.ts", edits: 2, lastStep: 5 },
      { path: "src/b.ts", edits: 1, lastStep: 5 },
    ]);
  });
});

describe("formatReplayElapsed", () => {
  it("formats minutes and hours", () => {
    expect(formatReplayElapsed("2026-11-29T10:00:00Z", "2026-11-29T10:03:07Z")).toBe("3:07");
    expect(formatReplayElapsed("2026-11-29T10:00:00Z", "2026-11-29T11:02:03Z")).toBe("1:02:03");
  });
});

describe("linePatch", () => {
  it("marks removed and added lines around shared ones", () => {
    expect(linePatch("a\nb\nc", "a\nB\nc\nd")).toBe(" a\n+B\n-b\n c\n+d");
    expect(linePatch(undefined, "new")).toBe("+new");
    expect(linePatch(undefined, undefined)).toBeNull();
  });
});
