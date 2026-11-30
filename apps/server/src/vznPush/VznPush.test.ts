import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { finishAlertAllowed, pushAlertFor, threadPushMessage } from "./VznPush.ts";

describe("pushAlertFor", () => {
  it("alerts each time a thread starts waiting on the user", () => {
    expect(pushAlertFor("running", "waiting_for_approval")).toBe("waiting_for_approval");
    expect(pushAlertFor(undefined, "waiting_for_input")).toBe("waiting_for_input");
    expect(pushAlertFor("waiting_for_input", "waiting_for_input")).toBeNull();
  });

  it("alerts a finished run only when it was seen running", () => {
    expect(pushAlertFor("running", "completed")).toBe("completed");
    expect(pushAlertFor("waiting_for_approval", "failed")).toBe("failed");
    expect(pushAlertFor(undefined, "completed")).toBeNull();
    expect(pushAlertFor("completed", "completed")).toBeNull();
    expect(pushAlertFor("waiting_for_input", "running")).toBeNull();
  });
});

describe("threadPushMessage", () => {
  it("links to the thread on the host", () => {
    expect(
      threadPushMessage({
        environmentId: "env-1" as EnvironmentId,
        threadId: "thread:a b" as ThreadId,
        threadTitle: "Fix login",
        projectTitle: "web",
        phase: "waiting_for_approval",
      }),
    ).toEqual({
      title: "Fix login",
      body: "Needs your approval · web",
      url: "/env-1/thread%3Aa%20b",
      tag: "thread:thread:a b",
    });
  });
});

describe("finishAlertAllowed", () => {
  it("says Finished once per run the user started", () => {
    expect(finishAlertAllowed(undefined, { id: "run-1", backgroundWake: false })).toBe(true);
    // A background task held the run open, then it completed again.
    expect(finishAlertAllowed("run-1", { id: "run-1", backgroundWake: false })).toBe(false);
    // Each finished background task wakes the thread with a new run.
    expect(finishAlertAllowed("run-1", { id: "run-2", backgroundWake: true })).toBe(false);
    // The user's next message is new work.
    expect(finishAlertAllowed("run-1", { id: "run-3", backgroundWake: false })).toBe(true);
  });

  it("lets a background run finish alert when nothing was reported yet", () => {
    expect(finishAlertAllowed(undefined, { id: "run-2", backgroundWake: true })).toBe(true);
  });
});
