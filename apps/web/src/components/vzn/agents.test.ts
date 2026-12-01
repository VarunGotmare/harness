import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { crewCardTask, formatElapsed } from "./agents";

describe("formatElapsed", () => {
  const start = "2026-11-30T10:00:00.000Z";
  const startMs = Date.parse(start);

  it("counts from the start to the given now, so a ticking clock moves it", () => {
    expect(formatElapsed(start, startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs + 1_000)).toBe("0:01");
    expect(formatElapsed(start, startMs + 75_000)).toBe("1:15");
    expect(formatElapsed(start, startMs + 61 * 60_000)).toBe("61:00");
  });

  it("shows 0:00 for a missing, bad or future start", () => {
    expect(formatElapsed(null, startMs)).toBe("0:00");
    expect(formatElapsed(undefined, startMs)).toBe("0:00");
    expect(formatElapsed("not a date", startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs - 5_000)).toBe("0:00");
  });
});

const task = (
  title: string,
  options: { readonly status?: string; readonly asks?: boolean; readonly archived?: boolean } = {},
) =>
  ({
    title,
    archivedAt: options.archived ? "2026-11-30T09:00:00.000Z" : null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    runtime: options.status ? { status: options.status, lastError: null } : null,
  }) as unknown as EnvironmentThreadShell;

describe("crewCardTask", () => {
  it("is null when the agent has no tasks", () => {
    expect(crewCardTask([])).toBeNull();
  });

  it("shows the newest task as the last one while the agent is idle", () => {
    expect(crewCardTask([task("[Bob] Ship the fix"), task("[Bob] Older")])).toEqual({
      kind: "last",
      title: "Ship the fix",
    });
  });

  it("shows the running task as working, even when a newer one is done", () => {
    expect(
      crewCardTask([task("[Bob] Done one"), task("[Bob] Build it", { status: "running" })]),
    ).toEqual({ kind: "working", title: "Build it" });
  });

  it("counts a task waiting on you as working", () => {
    expect(crewCardTask([task("[Bob] Needs approval", { asks: true })])).toEqual({
      kind: "working",
      title: "Needs approval",
    });
  });

  it("ignores archived tasks when deciding what is running", () => {
    expect(
      crewCardTask([
        task("[Bob] Newest"),
        task("[Bob] Old", { status: "running", archived: true }),
      ]),
    ).toEqual({ kind: "last", title: "Newest" });
  });

  it("prefers the newest unarchived task as the last one", () => {
    expect(crewCardTask([task("[Bob] Archived", { archived: true }), task("[Bob] Kept")])).toEqual({
      kind: "last",
      title: "Kept",
    });
  });

  it("falls back to an archived task when every task is archived", () => {
    expect(crewCardTask([task("[Bob] Only one", { archived: true })])).toEqual({
      kind: "last",
      title: "Only one",
    });
  });

  it("has no pill for a task with an empty title", () => {
    expect(crewCardTask([task("[Bob]  ")])).toBeNull();
  });
});
