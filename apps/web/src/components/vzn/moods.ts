import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import { agentState, taskState, type AgentState } from "./agents";
import { handoffStage } from "./handoffs";

/** The expression an agent's face wears, read from what it is really doing. */
export type AgentMood =
  | "focused"
  | "patient"
  | "sweating"
  | "smug"
  | "asleep"
  | "needs-you"
  | "blocked"
  | "idle";

/** A fresh ship keeps the face smug this long. */
export const SMUG_MS = 10 * 60_000;
/** An agent with nothing to do for this long dozes off. */
export const ASLEEP_MS = 24 * 60 * 60_000;

/** Failures the agent can't fix by trying again: a limit, a refused permission, a lost connection. */
const STUCK_CLASSES = new Set(["usage_limit", "permission_error", "transport_error"]);

const parseMs = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** A running task that is only waiting: on a background job, another thread, or its own wake-up. */
function isWaiting(thread: EnvironmentThreadShell) {
  return (
    thread.runtime?.status === "waiting" ||
    thread.blockedOnThreadWait === true ||
    thread.pendingBackgroundTasks.length > 0
  );
}

/** When the agent last shipped: its newest merged pull request, or a task marked done. */
function lastShippedAt(threads: ReadonlyArray<EnvironmentThreadShell>): number | null {
  let latest: number | null = null;
  for (const thread of threads) {
    const links = visibleThreadPullRequests(thread.pullRequests);
    for (const link of links) {
      if (link.snapshot?.state !== "merged") continue;
      const at = parseMs(link.snapshot.mergedAt) ?? parseMs(link.snapshot.updatedAt);
      if (at !== null && (latest === null || at > latest)) latest = at;
    }
    // A task with no pull request ships when you resolve it.
    if (links.length === 0 && handoffStage(thread).stage === "shipped") {
      const at = parseMs(thread.updatedAt);
      if (at !== null && (latest === null || at > latest)) latest = at;
    }
  }
  return latest;
}

/**
 * The face for an agent's threads (newest first, as `threadsByAgent` gives them) at `nowMs`.
 * Asking you or stuck on its setup win; then a run that failed makes it sweat; then working or
 * waiting; then a fresh ship; then a long quiet sends it to sleep.
 */
export function agentMood(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowMs: number,
  state: AgentState = agentState(threads),
): AgentMood {
  if (state === "needs-you") return "needs-you";
  const live = threads.filter((thread) => thread.archivedAt === null);
  if (state === "working") {
    const running = live.filter((thread) => {
      const task = taskState(thread);
      return task === "running" || task === "queued";
    });
    // Patient only when nothing it owns is actively generating.
    return running.length > 0 && running.every(isWaiting) ? "patient" : "focused";
  }
  if (state === "blocked") {
    const runtime = threads[0]?.runtime;
    const stuck =
      STUCK_CLASSES.has(runtime?.lastErrorClass ?? "") || Boolean(runtime?.usageLimitResetAt);
    return stuck ? "blocked" : "sweating";
  }
  // A run that ended but still waits on a PR watch or background work is In review, not working,
  // yet its agent is still waiting on something.
  if (live.some((thread) => thread.runtime?.status === "waiting")) return "patient";
  const shipped = lastShippedAt(threads);
  if (shipped !== null && nowMs - shipped >= 0 && nowMs - shipped < SMUG_MS) return "smug";
  if (threads.length === 0) return "idle";
  const lastActive = Math.max(
    shipped ?? 0,
    ...threads.map((thread) => parseMs(thread.updatedAt) ?? 0),
  );
  return lastActive > 0 && nowMs - lastActive >= ASLEEP_MS ? "asleep" : "idle";
}

/** The state a face falls back to when no mood is given, as before moods existed. */
export function moodForState(state: AgentState): AgentMood {
  return state === "working" ? "focused" : state;
}
