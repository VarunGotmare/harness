import { describe, expect, it } from "@effect/vitest";
import { ThreadId, type OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  isSpaceFolder,
  relaysToSpace,
  spaceRosterNotification,
  spaceRosterWakeText,
  spaceThreadUpdate,
  spaceUpdateNotification,
  spaceUpdateWakeText,
} from "./spaceUpdates.ts";

type Shell = Parameters<typeof spaceThreadUpdate>[0];

const shell = (overrides: Partial<Shell> = {}): Shell => ({
  id: ThreadId.make("thread-a"),
  title: "Fix login",
  tags: [],
  lineage: {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("thread-a"),
  },
  status: "completed",
  lastError: null,
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  archivedAt: null,
  ...overrides,
});

const pending = (kind: "user_input" | "command_execution_approval") =>
  ({
    id: "request-1",
    kind,
    createdAt: DateTime.makeUnsafe(0),
  }) as unknown as NonNullable<OrchestrationV2ThreadShell["pendingRuntimeRequest"]>;

describe("spaceThreadUpdate", () => {
  it("reports a waiting question as needing the user, even while the run waits", () => {
    expect(
      spaceThreadUpdate(shell({ status: "waiting", pendingRuntimeRequest: pending("user_input") })),
    ).toMatchObject({ state: "needs_you", detail: "Asked a question" });
  });

  it("reports a finished thread with the first line of its last reply", () => {
    expect(
      spaceThreadUpdate(
        shell({
          latestVisibleMessage: {
            role: "assistant",
            text: "## Opened PR #12\n\nIt fixes the redirect.",
          } as Shell["latestVisibleMessage"],
        }),
      ),
    ).toMatchObject({ state: "done", detail: "Opened PR #12" });
  });

  it("reports a failure with its error, a running thread as working, a stopped one not at all", () => {
    expect(spaceThreadUpdate(shell({ status: "failed", lastError: "Usage limit" }))).toMatchObject({
      state: "failed",
      detail: "Usage limit",
    });
    expect(spaceThreadUpdate(shell({ status: "running" }))?.state).toBe("working");
    expect(spaceThreadUpdate(shell({ status: "cancelled" }))).toBeNull();
  });
});

describe("relaysToSpace", () => {
  it("leaves out the orchestrator, side chats and native subagents", () => {
    expect(relaysToSpace(shell())).toBe(true);
    expect(relaysToSpace(shell({ tags: ["vzn:coordinator"] }))).toBe(false);
    expect(
      relaysToSpace(
        shell({
          lineage: {
            parentThreadId: ThreadId.make("p"),
            relationshipToParent: "subagent",
            rootThreadId: ThreadId.make("p"),
          },
        }),
      ),
    ).toBe(false);
    expect(
      relaysToSpace(
        shell({
          lineage: {
            parentThreadId: ThreadId.make("p"),
            relationshipToParent: "fork",
            rootThreadId: ThreadId.make("p"),
            sideChat: true,
          },
        }),
      ),
    ).toBe(false);
  });
});

it("recognises a Space's own folder on either path style", () => {
  expect(isSpaceFolder("/home/u/.vzn/projects/spaces/revolio", "/home/u/.vzn/projects")).toBe(true);
  expect(
    isSpaceFolder("C:\\Users\\u\\.vzn\\projects\\spaces\\x", "C:\\Users\\u\\.vzn\\projects"),
  ).toBe(true);
  expect(isSpaceFolder("/home/u/code/app", "/home/u/.vzn/projects")).toBe(false);
});

describe("space update", () => {
  const updates = [
    { threadId: ThreadId.make("a"), title: "Fix login", state: "done", detail: "Opened PR #12" },
    { threadId: ThreadId.make("b"), title: "Pick a logo", state: "needs_you" },
    { threadId: ThreadId.make("c"), title: "Write docs", state: "working" },
  ] as const;

  it("sums up a batch on the card and carries every thread", () => {
    const notification = spaceUpdateNotification(updates);
    expect(notification.summary).toBe("Thread updates: 1 waits for you, 1 in review");
    expect(notification.outcome).toBe("updated");
    expect(notification.source).toEqual({ kind: "space_threads", threads: updates });
  });

  it("names a single thread on its own", () => {
    expect(spaceUpdateNotification([updates[0]]).summary).toBe("“Fix login” is ready for review");
  });

  it("groups the wake text the way the card does", () => {
    const text = spaceUpdateWakeText(updates);
    expect(text.indexOf("Waiting for you:")).toBeLessThan(text.indexOf("In review:"));
    expect(text.indexOf("In review:")).toBeLessThan(text.indexOf("Still working:"));
    expect(text).toContain('- "Fix login" (threadId a): Opened PR #12');
    expect(text).not.toContain("Failed:");
    // How to act on an update lives once in the main chat's system prompt, not in every wake.
    expect(text).not.toContain("t3_pending_request");
  });

  it("lists every thread again after the orchestrator compacts, as a quiet row", () => {
    const text = spaceRosterWakeText(updates);
    expect(text).toContain("compacted");
    expect(text).toContain('- "Pick a logo" (threadId b)');
    expect(text).toContain('- "Write docs" (threadId c)');
    expect(spaceRosterNotification(updates)).toEqual({
      source: { kind: "system" },
      outcome: "updated",
      summary: "Caught up on 3 Space threads after compacting",
    });
    expect(spaceRosterNotification([updates[0]]).summary).toBe(
      "Caught up on 1 Space thread after compacting",
    );
  });
});
