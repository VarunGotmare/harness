import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DesktopTrayStatus } from "@t3tools/contracts";

import { agentState, taskState, threadsByAgent, type VznAgent } from "./agents";

const MAX_TRAY_THREADS = 5;
// The desktop main process rejects a whole status update over these limits, so stay under them.
export const MAX_TRAY_TITLE_LENGTH = 200;
export const MAX_TRAY_ID_LENGTH = 256;

/** Cuts a title to at most `max` UTF-16 units without leaving half a surrogate pair. */
export function shortenTrayTitle(title: string, max = MAX_TRAY_TITLE_LENGTH): string {
  if (title.length <= max) return title;
  let cut = title.slice(0, max - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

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
      // A cut-down ID would open the wrong thread, so an over-long one is left out instead.
      .filter(
        (thread) =>
          thread.environmentId.length <= MAX_TRAY_ID_LENGTH &&
          thread.id.length <= MAX_TRAY_ID_LENGTH,
      )
      .slice(0, MAX_TRAY_THREADS)
      .map((thread) => ({
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: shortenTrayTitle(thread.title),
      })),
  };
}
