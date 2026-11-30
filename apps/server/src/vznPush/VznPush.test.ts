import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { onePerDevice, pushAlertFor, threadPushMessage } from "./VznPush.ts";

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

describe("onePerDevice", () => {
  it("keeps only the newest subscription from the same phone", () => {
    const device = (endpoint: string, label: string) => ({ endpoint, label });
    expect(
      onePerDevice([
        device("https://web.push.apple.com/new", "iPhone"),
        device("https://web.push.apple.com/older", "iPhone"),
        device("https://fcm.googleapis.com/fcm/send/a", "Android"),
        device("https://web.push.apple.com/oldest", "iPhone"),
        device("https://web.push.apple.com/ipad", "iPad"),
      ]).map((kept) => kept.endpoint),
    ).toEqual([
      "https://web.push.apple.com/new",
      "https://fcm.googleapis.com/fcm/send/a",
      "https://web.push.apple.com/ipad",
    ]);
  });
});
