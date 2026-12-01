import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  resolvedPullRequestPill,
  safePullRequestHref,
  showsResolvedThread,
} from "./resolvedThreadFooter.logic";

const link = (
  number: number,
  linkedAt: string,
  snapshot: Partial<NonNullable<ThreadPullRequestLink["snapshot"]>> | null,
): ThreadPullRequestLink =>
  ({
    host: "github.com",
    repository: "YuvrajxGarg/harness",
    number,
    url: `https://github.com/YuvrajxGarg/harness/pull/${number}`,
    source: "agent",
    linkedAt,
    snapshot:
      snapshot === null
        ? null
        : {
            state: "open",
            title: "A change",
            headBranch: `feat/pr-${number}`,
            baseBranch: "main",
            isDraft: false,
            updatedAt: null,
            syncedAt: linkedAt,
            ...snapshot,
          },
    stack: null,
  }) as unknown as ThreadPullRequestLink;

describe("resolvedPullRequestPill", () => {
  it("is null without linked pull requests", () => {
    expect(resolvedPullRequestPill(undefined)).toBeNull();
    expect(resolvedPullRequestPill([])).toBeNull();
  });

  it("shows the most recently linked pull request with its branch and state", () => {
    const pill = resolvedPullRequestPill([
      link(55, "2026-11-30T10:00:00.000Z", { state: "closed" }),
      link(57, "2026-12-01T10:00:00.000Z", { state: "merged" }),
    ]);
    expect(pill).toEqual({
      key: "github.com/YuvrajxGarg/harness#57",
      number: 57,
      url: "https://github.com/YuvrajxGarg/harness/pull/57",
      branch: "feat/pr-57",
      state: "merged",
    });
  });

  it("reads a draft as draft and an unsynced link as open", () => {
    expect(
      resolvedPullRequestPill([link(3, "2026-12-01T10:00:00.000Z", { isDraft: true })])?.state,
    ).toBe("draft");
    const unsynced = resolvedPullRequestPill([link(4, "2026-12-01T10:00:00.000Z", null)]);
    expect(unsynced?.state).toBe("open");
    expect(unsynced?.branch).toBeNull();
  });
});

describe("safePullRequestHref", () => {
  it("keeps https links and drops everything else", () => {
    expect(safePullRequestHref("https://github.com/o/r/pull/1")).toBe(
      "https://github.com/o/r/pull/1",
    );
    expect(safePullRequestHref("http://github.com/o/r/pull/1")).toBeNull();
    expect(safePullRequestHref("javascript:alert(1)")).toBeNull();
    expect(safePullRequestHref("not a url")).toBeNull();
  });
});

describe("showsResolvedThread", () => {
  const thread = (
    settledOverride: "settled" | "active" | null,
    parentThreadId: string | null,
    tags: ReadonlyArray<string>,
  ) =>
    ({
      settledOverride,
      lineage: { rootThreadId: "root", parentThreadId, relationshipToParent: null },
      source: { tags },
    }) as unknown as Parameters<typeof showsResolvedThread>[0];

  it("shows the resolved line and banner on a settled thread", () => {
    expect(showsResolvedThread(thread("settled", null, []))).toBe(true);
    expect(showsResolvedThread(thread("settled", "lead", ["vzn:coordinator"]))).toBe(true);
    expect(showsResolvedThread(thread("active", null, []))).toBe(false);
    expect(showsResolvedThread(null)).toBe(false);
  });

  it("never shows them on a Space's main chat, even one an older build settled", () => {
    expect(showsResolvedThread(thread("settled", null, ["vzn:coordinator"]))).toBe(false);
  });
});
