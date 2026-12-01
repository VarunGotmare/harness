import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { backgroundHint, taskState, threadLane } from "./lanes";

const shell = (overrides: Record<string, unknown> = {}) =>
  ({
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    interactionMode: "default",
    hasActionableProposedPlan: false,
    runtime: { status: "completed", lastError: null },
    settledOverride: null,
    pullRequests: [],
    pendingBackgroundTasks: [],
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const pr = (state: "open" | "merged" | "closed") => ({
  host: "github.com",
  repository: "o/r",
  number: 7,
  url: "https://github.com/o/r/pull/7",
  source: "agent",
  linkedAt: "2026-11-29T06:00:00.000Z",
  snapshot: { state, isDraft: false },
});

const prWatch = { taskId: "pull-request-watch:github.com/o/r#7", kind: "background_task" };

describe("thread lanes", () => {
  it("puts an active provider run in Working", () => {
    for (const status of ["preparing", "starting", "running", "queued"]) {
      expect(threadLane(shell({ runtime: { status, lastError: null } }))).toBe("working");
    }
  });

  it("puts approvals, questions, plans, sub-task requests and guests in Waiting for you", () => {
    expect(threadLane(shell({ hasPendingApprovals: true }))).toBe("waiting");
    expect(threadLane(shell({ hasPendingUserInput: true, runtime: { status: "running" } }))).toBe(
      "waiting",
    );
    expect(threadLane(shell({ pendingSubagentRequest: "approval" }))).toBe("waiting");
    expect(threadLane(shell({ pendingGuestMessageCount: 1 }))).toBe("waiting");
    expect(threadLane(shell({ interactionMode: "plan", hasActionableProposedPlan: true }))).toBe(
      "waiting",
    );
    expect(taskState(shell({ runtime: { status: "failed", lastError: "boom" } }))).toBe("failed");
    expect(threadLane(shell({ runtime: { status: "failed", lastError: "boom" } }))).toBe("waiting");
  });

  it("keeps a finished run In review until it is resolved", () => {
    expect(threadLane(shell())).toBe("review");
    expect(threadLane(shell({ runtime: null }))).toBe("review");
    expect(threadLane(shell({ pullRequests: [pr("open")] }))).toBe("review");
    // Reopened by the user: open again, not finished.
    expect(threadLane(shell({ settledOverride: "active" }))).toBe("review");
  });

  it("finishes a resolved thread or one whose pull requests all merged or closed", () => {
    expect(threadLane(shell({ settledOverride: "settled" }))).toBe("finished");
    expect(threadLane(shell({ pullRequests: [pr("merged")] }))).toBe("finished");
    expect(threadLane(shell({ pullRequests: [pr("closed"), pr("merged")] }))).toBe("finished");
    expect(threadLane(shell({ pullRequests: [pr("merged"), pr("open")] }))).toBe("review");
  });

  it("reopens a settled thread when a new run starts", () => {
    expect(threadLane(shell({ settledOverride: "settled", runtime: { status: "running" } }))).toBe(
      "working",
    );
  });

  it("puts a finished run that still watches its PR In review, not Working", () => {
    const watching = shell({
      runtime: { status: "waiting", lastError: null },
      pendingBackgroundTasks: [prWatch],
      pullRequests: [pr("open")],
    });
    expect(taskState(watching)).toBe("review");
    expect(threadLane(watching)).toBe("review");
    expect(backgroundHint(watching)).toBe("pull-request");
  });

  it("hints at held background work, but not at a dev server left running", () => {
    expect(
      backgroundHint(
        shell({
          runtime: { status: "waiting", lastError: null },
          pendingBackgroundTasks: [{ taskId: "t1", kind: "subagent" }],
        }),
      ),
    ).toBe("background");
    expect(
      backgroundHint(shell({ pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }] })),
    ).toBeNull();
    expect(
      backgroundHint(shell({ runtime: { status: "running" }, pendingBackgroundTasks: [prWatch] })),
    ).toBeNull();
  });
});
