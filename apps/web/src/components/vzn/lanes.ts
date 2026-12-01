import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

/**
 * Where a thread stands, derived from live state. Working is an active provider run only; a run
 * that ended but still watches a PR is In review. Failed waits on you. Finished means you resolved
 * it, its PRs merged or closed, or it settled after idling.
 */
export type TaskState = "running" | "queued" | "needs-you" | "failed" | "review" | "finished";

/** The four lanes the board, the Space thread list and the sidebar group threads into. */
export type ThreadLane = "working" | "waiting" | "review" | "finished";

type LaneFields = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "interactionMode"
  | "hasActionableProposedPlan"
  | "runtime"
  | "settledOverride"
  | "pullRequests"
  | "pendingBackgroundTasks"
>;

/** Every pull request the thread made has merged or closed. */
function pullRequestsFinished(thread: Pick<EnvironmentThreadShell, "pullRequests">) {
  // Older shells and lightweight rows can leave the list out.
  const links = visibleThreadPullRequests(thread.pullRequests ?? []);
  return (
    links.length > 0 &&
    links.every((link) => link.snapshot?.state === "merged" || link.snapshot?.state === "closed")
  );
}

export function taskState(thread: LaneFields): TaskState {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  ) {
    return "needs-you";
  }
  const status = thread.runtime?.status;
  if (status === "queued") return "queued";
  if (status === "preparing" || status === "starting" || status === "running") return "running";
  // A proposed plan waits on you to approve it once the run that wrote it stops.
  if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) return "needs-you";
  if (thread.settledOverride === "settled" || pullRequestsFinished(thread)) return "finished";
  if (thread.runtime?.lastError) return "failed";
  return "review";
}

function laneOfState(state: TaskState): ThreadLane {
  switch (state) {
    case "queued":
    case "running":
      return "working";
    case "needs-you":
    case "failed":
      return "waiting";
    case "review":
      return "review";
    case "finished":
      return "finished";
  }
}

export function threadLane(thread: LaneFields): ThreadLane {
  return laneOfState(taskState(thread));
}

/** What an In review thread still watches after its run ended, shown as a small hint. */
export type BackgroundHint = "pull-request" | "background";

export function backgroundHint(thread: LaneFields): BackgroundHint | null {
  const state = taskState(thread);
  if (state !== "review" && state !== "failed") return null;
  const tasks = thread.pendingBackgroundTasks ?? [];
  if (tasks.some(isPullRequestWatchTask)) return "pull-request";
  return backgroundWorkHoldsCompletion(tasks) || thread.runtime?.status === "waiting"
    ? "background"
    : null;
}
