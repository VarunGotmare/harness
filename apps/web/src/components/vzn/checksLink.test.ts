import { describe, expect, it } from "vite-plus/test";

import { githubChecksUrl, pullRequestUrlHost } from "./checksLink";

const repository = {
  canonicalKey: "github.com/yuvrajxgarg/harness",
  owner: "YuvrajxGarg",
  name: "harness",
};

describe("githubChecksUrl", () => {
  it("links the first GitHub pull request's checks tab", () => {
    expect(
      githubChecksUrl({
        pullRequests: [
          { host: "gitlab.com", repository: "a/b", number: 3 },
          { host: "github.com", repository: "YuvrajxGarg/harness", number: 70 },
        ],
        repository,
        branch: "vzn/checks",
      }),
    ).toBe("https://github.com/YuvrajxGarg/harness/pull/70/checks");
  });

  it("falls back to the branch's Actions runs, the branch encoded", () => {
    expect(githubChecksUrl({ pullRequests: [], repository, branch: "vzn/one-row#1&x" })).toBe(
      "https://github.com/YuvrajxGarg/harness/actions?query=branch%3Avzn%2Fone-row%231%26x",
    );
  });

  it("links nothing without a GitHub pull request or a GitHub repository and branch", () => {
    expect(githubChecksUrl({ pullRequests: [], repository, branch: null })).toBeNull();
    expect(githubChecksUrl({ pullRequests: [], repository: null, branch: "main" })).toBeNull();
    expect(
      githubChecksUrl({
        pullRequests: [],
        repository: { ...repository, canonicalKey: "gitlab.com/yuvrajxgarg/harness" },
        branch: "main",
      }),
    ).toBeNull();
  });

  it("refuses values that could point the link elsewhere", () => {
    const bad = [
      { host: "github.com", repository: "../evil", number: 1 },
      { host: "github.com", repository: "owner/repo/extra", number: 1 },
      { host: "github.com", repository: "-owner/repo", number: 1 },
      { host: "github.com", repository: "owner/re po", number: 1 },
      { host: "github.com", repository: "owner/repo", number: 0 },
      { host: "github.com", repository: "owner/repo", number: 1.5 },
      { host: "github.com.evil.io", repository: "owner/repo", number: 1 },
    ];
    expect(githubChecksUrl({ pullRequests: bad, repository: null, branch: null })).toBeNull();
    for (const branch of ["", "a..b", "-x", "a b", "x\u0000y", "a/", "x.lock", "a@{1}"]) {
      expect(githubChecksUrl({ pullRequests: [], repository, branch })).toBeNull();
    }
    expect(
      githubChecksUrl({
        pullRequests: [],
        repository: { ...repository, name: ".." },
        branch: "main",
      }),
    ).toBeNull();
  });
});

describe("pullRequestUrlHost", () => {
  it("reads the host of an https URL only", () => {
    expect(pullRequestUrlHost("https://GitHub.com/a/b/pull/1")).toBe("github.com");
    expect(pullRequestUrlHost("javascript:alert(1)")).toBeNull();
    expect(pullRequestUrlHost("not a url")).toBeNull();
  });
});
