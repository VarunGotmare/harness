import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "./agents";
import { handoffAction, handoffStage, listHandoffs } from "./handoffs";

const lead = toVznAgent({ name: "homelander", lead: true, filePath: "", prompt: "" } as never);
const batman = toVznAgent({ name: "batman", filePath: "", prompt: "" } as never);
const agents = [lead, batman];

const pr = (state: "open" | "merged", extra: Record<string, unknown> = {}) => ({
  host: "github.com",
  repository: "o/r",
  number: 7,
  url: "https://github.com/o/r/pull/7",
  source: "agent",
  linkedAt: "2026-11-29T06:00:00.000Z",
  snapshot: { state, isDraft: false, mergeability: "mergeable", ...extra },
  stack: null,
});

const thread = (
  id: string,
  options: {
    readonly title?: string;
    readonly parent?: string;
    readonly tags?: ReadonlyArray<string>;
    readonly runtime?: { status: string; lastError: string | null } | null;
    readonly started?: boolean;
    readonly asks?: boolean;
    readonly branch?: string | null;
    readonly pullRequests?: ReadonlyArray<unknown>;
    readonly settled?: boolean;
  } = {},
) =>
  ({
    environmentId: "env",
    id,
    projectId: "project",
    title: options.title ?? `[Batman] ${id}`,
    branch: options.branch ?? null,
    lineage: { parentThreadId: options.parent ?? null },
    source: { tags: options.tags ?? [] },
    archivedAt: null,
    deletedAt: null,
    settledOverride: options.settled ? "settled" : null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    runtime: options.runtime ?? null,
    latestRun: options.started === false ? null : { startedAt: "2026-11-29T06:00:00.000Z" },
    pullRequests: options.pullRequests ?? [],
    createdAt: "2026-11-29T06:00:00.000Z",
    updatedAt: "2026-11-29T06:00:00.000Z",
  }) as unknown as EnvironmentThreadShell;

describe("handoffs", () => {
  it("moves a task through the lanes as its thread moves on", () => {
    const stage = (t: EnvironmentThreadShell) => handoffStage(t);
    expect(stage(thread("new", { started: false }))).toEqual({ stage: "handed", stuck: false });
    expect(stage(thread("q", { runtime: { status: "queued", lastError: null } })).stage).toBe(
      "handed",
    );
    expect(stage(thread("run", { runtime: { status: "running", lastError: null } })).stage).toBe(
      "working",
    );
    expect(stage(thread("ask", { asks: true }))).toEqual({ stage: "needs-you", stuck: false });
    expect(stage(thread("err", { runtime: { status: "idle", lastError: "boom" } }))).toEqual({
      stage: "needs-you",
      stuck: true,
    });
    expect(stage(thread("fin")).stage).toBe("review");
    // Resolving settles the thread; the old done tag alone no longer finishes it.
    expect(stage(thread("resolved", { settled: true })).stage).toBe("shipped");
    expect(stage(thread("tag", { tags: ["vzn:done"] })).stage).toBe("review");
    expect(stage(thread("merged", { pullRequests: [pr("merged")] })).stage).toBe("shipped");
  });

  it("names who handed the task over", () => {
    const parent = thread("plan", { title: "[Homelander] plan" });
    const child = thread("dig", { parent: "plan" });
    const mine = thread("mine");
    const handoffs = listHandoffs([child, mine], [parent, child, mine], agents);
    expect(
      handoffs.map((handoff) => [
        handoff.thread.id,
        handoff.from === "you" ? "you" : handoff.from.name,
      ]),
    ).toEqual([
      ["dig", "homelander"],
      ["mine", "you"],
    ]);
  });

  it("offers the one click that moves each card on", () => {
    const action = (t: EnvironmentThreadShell) => handoffAction(listHandoffs([t], [t], agents)[0]!);
    expect(action(thread("ask", { asks: true }))).toBe("approve");
    expect(action(thread("err", { runtime: { status: "idle", lastError: "boom" } }))).toBe("retry");
    expect(action(thread("open", { pullRequests: [pr("open")] }))).toBe("merge");
    expect(action(thread("draft", { pullRequests: [pr("open", { isDraft: true })] }))).toBe(null);
    expect(action(thread("branch", { branch: "vzn/dig" }))).toBe("open-pr");
    expect(action(thread("plain"))).toBe("done");
    expect(action(thread("resolved", { settled: true }))).toBe("reopen");
    expect(action(thread("merged", { pullRequests: [pr("merged")] }))).toBe(null);
  });
});
