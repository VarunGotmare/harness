import { MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import {
  inSameProject,
  isLongReply,
  linkHosts,
  replyThreadIds,
  reportsToLead,
} from "./replyThreads";

const at = "2026-12-01T10:00:00.000Z";

const user = (id: string, text: string, extra: Record<string, unknown> = {}): TimelineEntry => ({
  id,
  kind: "message",
  createdAt: at,
  message: {
    id: MessageId.make(id),
    role: "user",
    text,
    runId: null,
    streaming: false,
    createdAt: at,
    updatedAt: at,
    ...extra,
  },
});

const reply = (id: string, run: string): TimelineEntry => ({
  id,
  kind: "message",
  createdAt: at,
  message: {
    id: MessageId.make(id),
    role: "assistant",
    text: "Short reply.",
    runId: RunId.make(run),
    streaming: false,
    createdAt: at,
    updatedAt: at,
  },
});

const notification = (id: string, source: unknown): TimelineEntry =>
  ({
    id,
    kind: "work",
    createdAt: at,
    entry: {
      id,
      createdAt: at,
      label: "update",
      tone: "info",
      structuredPayload: { type: "notification", source },
    },
  }) as unknown as TimelineEntry;

const send = (id: string, run: string, to: string): TimelineEntry => ({
  id,
  kind: "sent-message",
  createdAt: at,
  runId: RunId.make(run),
  text: "relay",
  recipientThreadId: ThreadId.make(to),
});

describe("replyThreadIds", () => {
  it("chips the first reply after a delegated result from one child", () => {
    const ids = replyThreadIds([
      user(
        "wake",
        "Delegated task t1 ([Bob] Fix the loader) in child thread child-1 [completed]:\nDone.",
        { createdBy: "agent", creationSource: "server" },
      ),
      reply("r1", "run-1"),
      reply("r2", "run-1"),
    ]);
    expect([...ids]).toEqual([["r1", "child-1"]]);
  });

  it("leaves a reply bare after a result from several children or the user's own message", () => {
    const ids = replyThreadIds([
      user(
        "wake",
        "Delegated task t1 in child thread a [completed]:\nOne.\n\nDelegated task t2 in child thread b [completed]:\nTwo.",
        { createdBy: "agent", creationSource: "server" },
      ),
      reply("r1", "run-1"),
      user("ask", "status?"),
      reply("r2", "run-2"),
    ]);
    expect(ids.size).toBe(0);
  });

  it("chips a reply after a Space update on one thread or a message a thread sent", () => {
    const ids = replyThreadIds([
      notification("n1", {
        kind: "space_threads",
        threads: [
          { threadId: "done-one", title: "Done", state: "done" },
          { threadId: "busy", title: "Busy", state: "working" },
        ],
      }),
      reply("r1", "run-1"),
      user("from", "Need a decision", { createdBy: "agent", senderThreadId: "asker" }),
      reply("r2", "run-2"),
      notification("n2", { kind: "delegated_task", taskIds: [], childThreadId: "kid" }),
      reply("r3", "run-3"),
    ]);
    expect([...ids]).toEqual([
      ["r1", "done-one"],
      ["r2", "asker"],
      ["r3", "kid"],
    ]);
  });

  it("chips a reply whose run relayed to exactly one thread", () => {
    const ids = replyThreadIds([
      user("ask", "tell the loader thread to ship"),
      send("s1", "run-1", "loader"),
      reply("r1", "run-1"),
      user("ask2", "tell both"),
      send("s2", "run-2", "a"),
      send("s3", "run-2", "b"),
      reply("r2", "run-2"),
    ]);
    expect([...ids]).toEqual([["r1", "loader"]]);
  });
});

describe("linkHosts", () => {
  it("lists each linked site once, in order", () => {
    expect(
      linkHosts(
        "See https://github.com/o/r/pull/4 and (https://www.vercel.com/x), again https://github.com/o/r.",
      ),
    ).toEqual(["github.com", "vercel.com"]);
    expect(linkHosts("No links here.")).toEqual([]);
  });
});

describe("isLongReply", () => {
  it("folds replies over four lines or about sixty words", () => {
    expect(isLongReply("The loader fix is merged and 0.5.9 is building now.")).toBe(false);
    expect(isLongReply(["- one", "- two", "- three", "- four"].join("\n"))).toBe(false);
    expect(isLongReply(["- one", "- two", "- three", "- four", "- five"].join("\n"))).toBe(true);
    expect(isLongReply(Array.from({ length: 61 }, () => "word").join(" "))).toBe(true);
  });

  it("does not count a card's fenced block", () => {
    const block = ["```vzn-status", ...Array.from({ length: 10 }, () => "{}"), "```"].join("\n");
    expect(isLongReply(`Here is where things stand.\n\n${block}`)).toBe(false);
  });
});

describe("inSameProject", () => {
  it("links only threads this client knows in the chat's project", () => {
    expect(inSameProject({ projectId: "space" }, { projectId: "space" })).toBe(true);
    expect(inSameProject({ projectId: "other" }, { projectId: "space" })).toBe(false);
    expect(inSameProject(null, { projectId: "space" })).toBe(false);
    expect(inSameProject({ projectId: "space" }, null)).toBe(false);
  });
});

describe("reportsToLead", () => {
  const child = (lineage: Record<string, unknown>, creationSource = "mcp", delegatedFrom = null) =>
    ({
      lineage: { parentThreadId: "lead", relationshipToParent: "subagent", ...lineage },
      delegatedFrom,
      source: { creationSource },
    }) as unknown as Parameters<typeof reportsToLead>[0];

  it("folds a delegate_task child's report to its lead", () => {
    expect(reportsToLead(child({}))).toBe("lead");
  });

  it("leaves native subagents, side chats, workflow steps and top-level threads alone", () => {
    expect(reportsToLead(child({}, "provider"))).toBeNull();
    expect(reportsToLead(child({ sideChat: true }))).toBeNull();
    expect(reportsToLead(child({ workflowStep: true }))).toBeNull();
    expect(reportsToLead(child({ parentThreadId: null }))).toBeNull();
    expect(reportsToLead(child({ relationshipToParent: "fork" }))).toBeNull();
    expect(reportsToLead(null)).toBeNull();
  });
});
