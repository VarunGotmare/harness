import { describe, expect, it } from "vite-plus/test";

import {
  extractLeadCards,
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
      { type: "done", result: "ok", pr: "javascript:alert(1)" },
      { type: "needs_you", question: "Pick", options: [] },
      { type: "party" },
    ]) {
      const reply = `Hi\n\n${fence(body)}`;
      expect(extractLeadCards(reply)).toEqual({ cards: [], text: reply });
    }
    const broken = "Hi\n\n```vzn-card\nnot json\n```";
    expect(extractLeadCards(broken).cards).toEqual([]);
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
