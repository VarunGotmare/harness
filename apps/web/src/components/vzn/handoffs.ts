import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import { agentForThread, taskState, type VznAgent } from "./agents";
import { SPACE_DONE_TAG } from "./spaces";

/** Where a handed-off task stands, left to right on the board. */
export type HandoffStage = "handed" | "working" | "needs-you" | "review" | "shipped";
export const HANDOFF_STAGES: ReadonlyArray<HandoffStage> = [
  "handed",
  "working",
  "needs-you",
  "review",
  "shipped",
];

export const HANDOFF_TONE: Record<HandoffStage | "stuck", string> = {
  handed: "#6aa6ff",
  working: "#f5c84c",
  "needs-you": "#f0a33a",
  stuck: "#f2667f",
  review: "#a78bfa",
  shipped: "#3ecf8e",
};

export interface Handoff {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
  /** The agent that handed the task over, or you when you assigned it. */
  readonly from: VznAgent | "you";
  readonly stage: HandoffStage;
  /** A needs-you task that stopped on an error rather than a question. */
  readonly stuck: boolean;
  readonly pullRequest: ThreadPullRequestLink | null;
}

/** The open pull request first, else the newest one the thread made. */
function handoffPullRequest(thread: EnvironmentThreadShell): ThreadPullRequestLink | null {
  const links = visibleThreadPullRequests(thread.pullRequests);
  const newest = links.toSorted((a, b) => b.linkedAt.localeCompare(a.linkedAt));
  return newest.find((link) => link.snapshot?.state === "open") ?? newest[0] ?? null;
}

export function handoffStage(
  thread: EnvironmentThreadShell,
  pullRequest = handoffPullRequest(thread),
): { readonly stage: HandoffStage; readonly stuck: boolean } {
  const state = taskState(thread);
  if (state === "needs-you") return { stage: "needs-you", stuck: false };
  if (state === "failed") return { stage: "needs-you", stuck: true };
  if (state === "running") return { stage: "working", stuck: false };
  if (state === "queued" || thread.latestRun === null) return { stage: "handed", stuck: false };
  const done =
    pullRequest?.snapshot?.state === "merged" ||
    (thread.source.tags ?? []).includes(SPACE_DONE_TAG);
  return { stage: done ? "shipped" : "review", stuck: false };
}

/** Every open agent task as a handoff, newest activity first. */
export function listHandoffs(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  allThreads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
): ReadonlyArray<Handoff> {
  const byId = new Map(
    allThreads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]),
  );
  return threads
    .filter((thread) => thread.archivedAt === null && thread.deletedAt === null)
    .map((thread) => {
      const parent = thread.lineage.parentThreadId
        ? byId.get(`${thread.environmentId}:${thread.lineage.parentThreadId}`)
        : undefined;
      const pullRequest = handoffPullRequest(thread);
      return {
        thread,
        agent: agentForThread(thread, agents),
        from: (parent ? agentForThread(parent, agents) : undefined) ?? "you",
        pullRequest,
        ...handoffStage(thread, pullRequest),
      } satisfies Handoff;
    })
    .toSorted((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
}

export function handoffsByStage(
  handoffs: ReadonlyArray<Handoff>,
): ReadonlyMap<HandoffStage, ReadonlyArray<Handoff>> {
  return new Map(
    HANDOFF_STAGES.map((stage) => [stage, handoffs.filter((handoff) => handoff.stage === stage)]),
  );
}

/** What the one-click button on a card does. */
export type HandoffAction = "approve" | "retry" | "merge" | "open-pr" | "done" | "reopen" | null;

export function handoffAction(handoff: Handoff): HandoffAction {
  const { stage, stuck, pullRequest, thread } = handoff;
  if (stage === "needs-you") return stuck ? "retry" : "approve";
  if (stage === "shipped") {
    return pullRequest?.snapshot?.state === "merged" ? null : "reopen";
  }
  if (stage !== "review") return null;
  const snapshot = pullRequest?.snapshot;
  if (snapshot?.state === "open") {
    return snapshot.isDraft || snapshot.mergeability === "conflicting" ? null : "merge";
  }
  return thread.branch !== null && pullRequest === null ? "open-pr" : "done";
}

/** Sent to the agent, which reads English. */
export const RETRY_PROMPT =
  "Your last run stopped with an error. Look at what failed, then try again from where you left off.";
export const OPEN_PR_PROMPT =
  "Push your branch and open a pull request for this work, with a short summary of the change.";
