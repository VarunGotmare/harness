import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import { isCoordinatorThread } from "../vzn/agents";

/**
 * Whether the chat reads as a resolved thread ("Resolved this thread", the Reopen banner).
 * A Space's main chat is never a thread that ends, so it never does, even if an older build
 * settled it.
 */
export function showsResolvedThread(
  shell: Pick<EnvironmentThreadShell, "settledOverride" | "lineage" | "source"> | null | undefined,
): boolean {
  return shell != null && shell.settledOverride === "settled" && !isCoordinatorThread(shell);
}

export type ResolvedPullRequestState = "open" | "draft" | "merged" | "closed";

/** The pull request a resolved thread shows above its composer: "#57 branch · Merged". */
export interface ResolvedPullRequestPill {
  readonly key: string;
  readonly number: number;
  readonly url: string;
  readonly branch: string | null;
  readonly state: ResolvedPullRequestState;
}

/** The thread's most recently linked pull request, or null when it has none to show. */
export function resolvedPullRequestPill(
  links: ReadonlyArray<ThreadPullRequestLink> | undefined,
): ResolvedPullRequestPill | null {
  const visible = visibleThreadPullRequests(links ?? []);
  if (visible.length === 0) return null;
  const latest = visible.reduce((best, link) =>
    Date.parse(link.linkedAt) > Date.parse(best.linkedAt) ? link : best,
  );
  const snapshot = latest.snapshot;
  const state: ResolvedPullRequestState =
    snapshot === null
      ? "open"
      : snapshot.state === "open" && snapshot.isDraft
        ? "draft"
        : snapshot.state;
  return {
    key: `${latest.host}/${latest.repository}#${latest.number}`,
    number: latest.number,
    url: latest.url,
    branch: snapshot?.headBranch ?? latest.stack?.layers.at(-1)?.headBranch ?? null,
    state,
  };
}

/** The pill's link, only for an https URL; anything else renders as plain text. */
export function safePullRequestHref(url: string): string | null {
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
