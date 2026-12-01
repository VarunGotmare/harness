import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { featuresFor } from "./AgentFace";
import { ASLEEP_MS, SMUG_MS, agentMood, moodForState } from "./moods";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const thread = (
  options: {
    readonly status?: string;
    readonly lastError?: string;
    readonly lastErrorClass?: string;
    readonly asks?: boolean;
    readonly background?: number;
    readonly waitsOnThread?: boolean;
    readonly updatedAt?: number;
    readonly mergedAt?: number;
    readonly done?: boolean;
  } = {},
) =>
  ({
    id: "t1",
    environmentId: "e1",
    title: "[Bob] Fix it",
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    blockedOnThreadWait: options.waitsOnThread === true,
    pendingBackgroundTasks: Array.from({ length: options.background ?? 0 }, () => ({})),
    latestRun: { runId: "r1", status: "completed" },
    runtime: {
      status: options.status ?? "idle",
      lastError: options.lastError ?? null,
      lastErrorClass: options.lastErrorClass ?? null,
    },
    updatedAt: iso(options.updatedAt ?? NOW - 60_000),
    source: { tags: [] },
    settledOverride: options.done ? "settled" : null,
    pullRequests:
      options.mergedAt === undefined
        ? []
        : [
            {
              host: "github.com",
              repository: "o/r",
              number: 7,
              url: "https://github.com/o/r/pull/7",
              source: "agent",
              linkedAt: iso(options.mergedAt - 3_600_000),
              stack: null,
              snapshot: {
                state: "merged",
                mergedAt: iso(options.mergedAt),
                updatedAt: iso(options.mergedAt),
              },
            },
          ],
  }) as unknown as EnvironmentThreadShell;

describe("agentMood", () => {
  it("is focused while a run is generating", () => {
    expect(agentMood([thread({ status: "running" })], NOW)).toBe("focused");
  });

  it("is patient while every running task only waits on a job or another thread", () => {
    expect(agentMood([thread({ status: "waiting" })], NOW)).toBe("patient");
    expect(agentMood([thread({ status: "running", background: 1 })], NOW)).toBe("patient");
    expect(agentMood([thread({ status: "running", waitsOnThread: true })], NOW)).toBe("patient");
  });

  it("stays focused when one task waits but another generates", () => {
    expect(
      agentMood([thread({ status: "running" }), thread({ status: "running", background: 2 })], NOW),
    ).toBe("focused");
  });

  it("sweats when its latest run failed, as a failing test run does", () => {
    expect(agentMood([thread({ lastError: "3 tests failed" })], NOW)).toBe("sweating");
  });

  it("is blocked when the failure is one it can't retry its way out of", () => {
    expect(agentMood([thread({ lastError: "limit", lastErrorClass: "usage_limit" })], NOW)).toBe(
      "blocked",
    );
    expect(
      agentMood([thread({ lastError: "denied", lastErrorClass: "permission_error" })], NOW),
    ).toBe("blocked");
  });

  it("asks for you above everything else", () => {
    expect(agentMood([thread({ asks: true }), thread({ status: "running" })], NOW)).toBe(
      "needs-you",
    );
  });

  it("is smug for a few minutes after a merge, then settles", () => {
    expect(agentMood([thread({ mergedAt: NOW - 60_000 })], NOW)).toBe("smug");
    expect(agentMood([thread({ mergedAt: NOW - SMUG_MS - 1 })], NOW)).toBe("idle");
  });

  it("is smug after a task is marked done", () => {
    expect(agentMood([thread({ done: true, updatedAt: NOW - 30_000 })], NOW)).toBe("smug");
  });

  it("falls asleep after a long quiet, but not with no tasks at all", () => {
    expect(agentMood([thread({ updatedAt: NOW - ASLEEP_MS - 1 })], NOW)).toBe("asleep");
    expect(agentMood([thread({ updatedAt: NOW - ASLEEP_MS + 60_000 })], NOW)).toBe("idle");
    expect(agentMood([], NOW)).toBe("idle");
  });

  it("works or fails before it can be smug", () => {
    expect(agentMood([thread({ status: "running", mergedAt: NOW - 1000 })], NOW)).toBe("focused");
  });
});

describe("moodForState", () => {
  it("keeps the old faces for callers without threads", () => {
    expect(moodForState("working")).toBe("focused");
    expect(moodForState("blocked")).toBe("blocked");
    expect(moodForState("needs-you")).toBe("needs-you");
    expect(moodForState("idle")).toBe("idle");
  });
});

describe("featuresFor", () => {
  it("gives each mood its own eyes and mouth", () => {
    const moods = ["focused", "patient", "sweating", "smug", "asleep", "blocked", "idle"] as const;
    const drawn = new Set(moods.map((mood) => JSON.stringify(featuresFor("smile", mood))));
    expect(drawn.size).toBe(moods.length);
  });

  it("keeps the face's own eyes when it needs you, with a worried mouth", () => {
    const eyes = featuresFor("cat", "needs-you").filter(([, y]) => y < 6);
    expect(eyes).toEqual(featuresFor("cat", "idle").filter(([, y]) => y < 6));
  });
});
