import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DesktopTrayStatus } from "@t3tools/contracts";

import { agentState, taskState, threadsByAgent, type VznAgent } from "./agents";

const MAX_TRAY_THREADS = 5;

/**
 * What the menu-bar pet shows: threads at work and threads waiting on you across every
 * environment, and crew members whose latest task failed.
 */
export function trayStatusFor(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
): DesktopTrayStatus {
  let working = 0;
  const waiting: EnvironmentThreadShell[] = [];
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    const state = taskState(thread);
    if (state === "running" || state === "queued") working += 1;
    else if (state === "needs-you") waiting.push(thread);
  }
  let blocked = 0;
  for (const owned of threadsByAgent(threads, agents).values()) {
    if (agentState(owned) === "blocked") blocked += 1;
  }
  return {
    working,
    needsYou: waiting.length,
    blocked,
    needsYouThreads: waiting
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MAX_TRAY_THREADS)
      .map((thread) => ({
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: thread.title,
      })),
  };
}
