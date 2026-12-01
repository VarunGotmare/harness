import { describe, expect, it } from "vite-plus/test";

import {
  dropInvalidOptionalFields,
  extractLeadCards,
  gitHubLinkTarget,
  pullRequestAction,
  pullRequestActionable,
  pullRequestLabel,
  reportViewer,
} from "./leadCards";

const fence = (body: unknown) => `\`\`\`vzn-card\n${JSON.stringify(body)}\n\`\`\``;

describe("lead cards", () => {
  it("reads every card out of a reply, in order", () => {
    const reply = [
      "Handed both off.",
      "",
      fence({
        type: "handoff",
        items: [
          { agent: "bob", task: "Fix the loader", threadId: "t1" },
          { agent: "walter", task: "Write release notes" },
        ],
      }),
      "",
      fence({
        type: "done",
        threadId: "t2",
        result: "Loader fix merged.",
        pr: "https://github.com/o/r/pull/57",
      }),
      fence({ type: "needs_you", question: "Delete the old domain?", options: ["Yes", "Keep it"] }),
      fence({ type: "stat", title: "Today", items: [{ label: "Threads", value: "4" }] }),
    ].join("\n");
    const { cards, text } = extractLeadCards(reply);
    expect(text).toBe("Handed both off.");
    expect(cards.map((card) => card.type)).toEqual(["handoff", "done", "needs_you", "stat"]);
  });

  it("leaves malformed, marked-up or unknown cards as text", () => {
    for (const body of [
      { type: "done" },
      { type: "done", result: "<script>x</script>" },
      { type: "needs_you", question: "Pick", options: [] },
      { type: "party" },
    ]) {
      const reply = `Hi\n\n${fence(body)}`;
      expect(extractLeadCards(reply)).toEqual({ cards: [], text: reply });
    }
    const broken = "Hi\n\n```vzn-card\nnot json\n```";
    expect(extractLeadCards(broken).cards).toEqual([]);
  });

  it("drops a bad optional field and keeps the card", () => {
    const release = "https://github.com/YuvrajxGarg/vzn/releases/tag/v0.5.11";
    // A release URL in `pr` is not a pull request: it moves to `link` instead of sinking the card.
    const done = extractLeadCards(
      `Shipped.\n\n${fence({ type: "done", threadId: "t1", result: "v0.5.11 is out.", pr: release })}`,
    );
    expect(done.text).toBe("Shipped.");
    expect(done.cards).toEqual([
      { type: "done", threadId: "t1", result: "v0.5.11 is out.", link: release },
    ]);

    for (const [body, expected] of [
      [
        { type: "done", result: "ok", pr: "javascript:alert(1)", threadId: "<b>" },
        { type: "done", result: "ok" },
      ],
      [
        {
          type: "done",
          result: "ok",
          pr: "https://github.com/o/r/pull/5",
          link: "http://github.com/o/r",
        },
        { type: "done", result: "ok", pr: "https://github.com/o/r/pull/5" },
      ],
      [
        { type: "needs_you", question: "Ship?", options: ["Yes"], threadId: 7, link: "nope" },
        { type: "needs_you", question: "Ship?", options: ["Yes"] },
      ],
      [
        { type: "stat", title: "x".repeat(200), items: [{ label: "A", value: "1" }] },
        { type: "stat", items: [{ label: "A", value: "1" }] },
      ],
      [
        { type: "handoff", items: [{ agent: "bob", task: "Fix", threadId: "" }] },
        { type: "handoff", items: [{ agent: "bob", task: "Fix" }] },
      ],
    ] as const) {
      expect(extractLeadCards(fence(body)).cards, JSON.stringify(body)).toEqual([expected]);
    }
  });

  it("still leaves a card with a missing or bad required field as text", () => {
    for (const body of [
      { type: "done", pr: "https://github.com/o/r/pull/5" },
      { type: "done", result: "", link: "https://github.com/o/r/commit/abc" },
      { type: "needs_you", question: "Ship?", options: [], link: "https://github.com/o/r" },
      { type: "handoff", items: [{ agent: "bob", threadId: "t1" }] },
    ]) {
      const reply = `Hi\n\n${fence(body)}`;
      expect(extractLeadCards(reply), JSON.stringify(body)).toEqual({ cards: [], text: reply });
    }
    expect(dropInvalidOptionalFields("x")).toBe("x");
    expect(dropInvalidOptionalFields({ type: "party", pr: 1 })).toEqual({ type: "party", pr: 1 });
  });

  it("keeps a link only when it is an https page on github.com itself", () => {
    for (const link of [
      "https://github.com/o/r/releases/tag/v0.5.11",
      "https://github.com/o/r/commit/0123456789abcdef",
      "https://github.com/o/r/actions/runs/46712345678",
      "https://github.com/o/r/actions/runs/46712345678/job/1?pr=3#step:2:4",
      "https://github.com/o/r",
    ]) {
      expect(extractLeadCards(fence({ type: "done", result: "ok", link })).cards, link).toEqual([
        { type: "done", result: "ok", link },
      ]);
    }
    for (const link of [
      "http://github.com/o/r/releases/tag/v1",
      "https://github.com.evil.com/o/r",
      "https://evil.com/github.com/o/r",
      "https://user:pw@github.com/o/r",
      "https://github.com:8443/o/r",
      "https://gist.github.com/o/r",
      "https://github.com/o",
      "https://github.com/o/r/<x>",
      "https://github.com/o/r/ x",
      "javascript:alert(1)//https://github.com/o/r",
      "//github.com/o/r",
    ]) {
      expect(extractLeadCards(fence({ type: "done", result: "ok", link })).cards, link).toEqual([
        { type: "done", result: "ok" },
      ]);
    }
  });

  it("names what a GitHub link points at", () => {
    const named = (url: string) => {
      const target = gitHubLinkTarget(url);
      return target === null ? null : `${target.kind}:${target.name}:${target.repo}`;
    };
    expect(named("https://github.com/YuvrajxGarg/vzn/releases/tag/v0.5.11")).toBe(
      "release:v0.5.11:YuvrajxGarg/vzn",
    );
    expect(named("https://github.com/o/r/releases")).toBe("releases::o/r");
    expect(named("https://github.com/o/r/commit/0123456789abcdef")).toBe("commit:0123456:o/r");
    expect(named("https://github.com/o/r/actions/runs/467123/job/9")).toBe("run:467123:o/r");
    expect(named("https://github.com/o/r/tree/release%2F1.0")).toBe("tree:release/1.0:o/r");
    expect(named("https://github.com/o/r/pull/57")).toBe("pull:57:o/r");
    expect(named("https://github.com/o/r/issues/3")).toBe("issue:3:o/r");
    expect(named("https://github.com/o/r/wiki")).toBe("repo:o/r:o/r");
    expect(named("https://gitlab.com/o/r/commit/abc")).toBeNull();
  });

  it("names a pull request and the message its buttons send", () => {
    expect(pullRequestLabel("https://github.com/o/r/pull/57")).toBe("o/r#57");
    expect(pullRequestLabel("https://gitlab.example.com/g/sub/r/pull/3/")).toBe("g/sub/r#3");
    expect(pullRequestAction("merge", "https://github.com/o/r/pull/57")).toBe(
      "Merge https://github.com/o/r/pull/57",
    );
  });
});

describe("pullRequestActionable", () => {
  it("offers Merge and Review only for an open pull request linked to the thread", () => {
    expect(pullRequestActionable("open")).toBe(true);
    // Not linked to the card's thread (any host or repo the lead wrote), merged or closed.
    expect(pullRequestActionable(null)).toBe(false);
    expect(pullRequestActionable("merged")).toBe(false);
    expect(pullRequestActionable("closed")).toBe(false);
  });
});

describe("report cards", () => {
  it("reads a report card with a safe path", () => {
    const card = { type: "report", title: "Audit", summary: "All clear.", path: "reports/a.html" };
    const { cards, text } = extractLeadCards(`Done.\n\n${fence(card)}`);
    expect(text).toBe("Done.");
    expect(cards).toEqual([card]);
  });

  it("leaves a report with a bad path or bad JSON as text", () => {
    for (const path of ["../a.md", "file:///a.md", "https://e.com/a.html", "a.exe", "~/a.md"]) {
      const reply = `Hi\n\n${fence({ type: "report", title: "T", summary: "S", path })}`;
      expect(extractLeadCards(reply), path).toEqual({ cards: [], text: reply });
    }
    const broken = '```vzn-card\n{"type":"report","title":"T",\n```';
    expect(extractLeadCards(broken).cards).toEqual([]);
  });

  it("opens a page in the artifact viewer and Markdown in the files viewer", () => {
    expect(reportViewer("r/a.html")).toBe("page");
    expect(reportViewer("r/a.HTM")).toBe("page");
    expect(reportViewer("r/a.md")).toBe("files");
  });
});
