import { describe, expect, it } from "vite-plus/test";

import { skipsGitHooks } from "./GitHooksGuard.ts";

describe("skipsGitHooks", () => {
  it.each([
    "git commit --no-verify -m wip",
    "git commit -nm wip",
    "git commit -an -m wip",
    "cd repo && git -C repo commit -m 'x' --no-verify",
    "git push --no-verify origin HEAD",
    "/usr/bin/git merge --no-verify main",
    "git -c user.name=x commit -n",
  ])("catches %s", (command) => {
    expect(skipsGitHooks(command)).toBe(true);
  });

  it.each([
    "git commit -m 'never use --no-verify'",
    'git commit -m "n"',
    "git commit -mn",
    "git commit -am wip",
    "git log -n 3",
    "git diff --no-verify",
    "echo --no-verify",
    "git commit -m wip -- --no-verify",
    "git push origin HEAD",
  ])("allows %s", (command) => {
    expect(skipsGitHooks(command)).toBe(false);
  });
});
