import type { ThreadPullRequestLink, ThreadPullRequestWatch } from "@t3tools/contracts";

type Snapshot = NonNullable<ThreadPullRequestLink["snapshot"]>;

export const HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
export const PR_URL = "https://github.com/o/app/pull/84";
export const PR_KEY = "github.com/o/app#84";

/** A linked, open, passing pull request, for tests. */
export function linkFixture(
  snapshot: Partial<Snapshot> | null = {},
  watch?: Partial<ThreadPullRequestWatch>,
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "o/app",
    number: 84,
    url: PR_URL,
    source: "agent",
    linkedAt: "2026-12-01T10:00:00.000Z",
    stack: null,
    snapshot:
      snapshot === null
        ? null
        : {
            state: "open",
            title: "Hide the pull request's own head branch from session filters",
            headBranch: "fix/filters",
            baseBranch: "main",
            isDraft: false,
            updatedAt: "2026-12-01T10:20:00.000Z",
            syncedAt: "2026-12-01T10:21:00.000Z",
            headSha: HEAD,
            checksState: "passing",
            mergeability: "mergeable",
            ...snapshot,
          },
    ...(watch === undefined
      ? {}
      : {
          watch: {
            startedAt: "2026-12-01T10:00:00.000Z",
            headSha: HEAD,
            failedChecks: [],
            passed: false,
            passedChecks: [],
            remarksThrough: "2026-12-01T10:00:00.000Z",
            remarkIds: [],
            conflicting: false,
            wakes: 0,
            ...watch,
          },
        }),
  } as ThreadPullRequestLink;
}
