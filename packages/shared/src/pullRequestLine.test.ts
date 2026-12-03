import { describe, expect, it } from "vite-plus/test";

import * as leadCards from "./leadCards.ts";
import { operationCounter } from "./operationCounter.ts";
import { parsePullRequestLine, pullRequestKey } from "./pullRequestLine.ts";

const URL = "https://github.com/YuvrajxGarg/harness/pull/84";
const SHA = "dc1782b0c0ffee00c0ffee00c0ffee00c0ffee00";

describe("parsePullRequestLine", () => {
  it.each([
    [`PR ${URL}, head ${SHA}, checks pending`, "checks pending"],
    [`PR ${URL}, head dc1782b, checks and reviews pending.`, "checks and reviews pending"],
    [`PR ${URL}, head ${SHA} (pushed), checks green, no reviews`, "checks green, no reviews"],
    [`PR ${URL}, head dc1782b, checks running and reviews none`, "checks running and reviews none"],
    [`Done.\n\nPR ${URL}, head ${SHA}, all checks passed; merged`, "all checks passed; merged"],
    [`Done.\r\nPR ${URL}, head ${SHA}, checks failing\n\n`, "checks failing"],
  ])("reads %j", (text, note) => {
    expect(parsePullRequestLine(text)).toMatchObject({ url: URL, number: 84, note });
  });

  it("gives the message back without the line", () => {
    const parsed = parsePullRequestLine(`Fixed it.\n\nPR ${URL}, head dc1782b, pending`);
    expect(parsed?.rest).toBe("Fixed it.");
    expect(parsed?.line).toBe(`PR ${URL}, head dc1782b, pending`);
  });

  it("takes only the last of two lines", () => {
    const first = `PR ${URL}, head dc1782b, one`;
    expect(parsePullRequestLine(`${first}\n${first.replace("84", "85")}`)).toMatchObject({
      number: 85,
      rest: first,
    });
  });

  it.each([
    ["more text after it", `PR ${URL}, head dc1782b, pending\nThanks`],
    ["inside a fence", `\`\`\`\nPR ${URL}, head dc1782b, pending`],
    ["inside a longer fence", `\`\`\`\`\n\`\`\`\nPR ${URL}, head dc1782b, pending`],
    ["inside a tilde fence", `~~~text\nPR ${URL}, head dc1782b, pending`],
    ["a quote", `> PR ${URL}, head dc1782b, pending`],
    ["directly under a quote", `> quoted\nPR ${URL}, head dc1782b, pending`],
    ["a list item", `- PR ${URL}, head dc1782b, pending`],
    ["indented", `    PR ${URL}, head dc1782b, pending`],
    ["another host", `PR https://evil.com/o/r/pull/84, head dc1782b, pending`],
    ["a lookalike host", `PR https://github.com.evil.com/o/r/pull/84, head dc1782b, pending`],
    ["a site page as owner", `PR https://github.com/settings/r/pull/84, head dc1782b, pending`],
    ["dot segments", `PR https://github.com/../r/pull/84, head dc1782b, pending`],
    ["a query", `PR ${URL}?x=1, head dc1782b, pending`],
    ["a short head", `PR ${URL}, head dc178, pending`],
    ["no head", `PR ${URL}, pending`],
    ["no note", `PR ${URL}, head dc1782b, `],
    ["markup", `PR ${URL}, head dc1782b, <b>passed</b>`],
    ["hidden characters", `PR ${URL}, head dc1782b, pass‮ed`],
  ])("leaves %s as text", (_name, text) => {
    expect(parsePullRequestLine(text)).toBeNull();
  });
});

describe("pullRequestKey", () => {
  it("is the same however the link was written", () => {
    expect(
      pullRequestKey(`${URL.toUpperCase().replace("HTTPS", "https").replace("PULL", "pull")}/`),
    ).toBe(pullRequestKey(URL));
    expect(pullRequestKey("https://github.com/o/r/issues/84")).toBeNull();
  });
});

describe("lines that only look like the last line", () => {
  const line = "PR https://github.com/o/r/pull/7, head abc1234, checks passed";
  it.each([
    ["an HTML comment", `<!--\n${line}`],
    ["an HTML comment over a blank line", `<!-- hidden\n\n${line}`],
    ["a quote that continues", `> quoted\nmore of it\n${line}`],
    ["a raw HTML block", `<pre>\n\n${line}`],
  ])("leaves one in %s as text", (_name, text) => {
    expect(parsePullRequestLine(text)).toBeNull();
  });
  it.each([
    ["a closed comment", `<!-- hidden -->\n\n${line}`],
    ["a quote that ended", `> quoted\n\nMine.\n${line}`],
    ["a closed raw block", `<pre>x</pre>\n\n${line}`],
  ])("reads one after %s", (_name, text) => {
    expect(parsePullRequestLine(text)?.number).toBe(7);
  });
});

it("reads a long reply in steps that grow with its length", () => {
  const { count, load } = operationCounter({ "./leadCards.ts": leadCards });
  const { parsePullRequestLine: parse } = load("./pullRequestLine.ts");
  const line = `PR ${URL}, head ${SHA}, checks passed`;
  for (const part of ["> a\n", "```\n", "<!-- ", "<pre>\n", "word\n", "- a\n", "\n "]) {
    const steps = [10_000, 20_000].map((size) =>
      count(() => parse!(`${part.repeat(size / part.length)}\n${line}`)),
    );
    expect(steps[1]! / steps[0]!, part).toBeLessThan(2.6);
  }
});
