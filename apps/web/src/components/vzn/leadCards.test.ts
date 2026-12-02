import { extractLeadCards } from "@t3tools/shared/leadCards";
import { decodeLeadCard, gitHubLinkTarget } from "@t3tools/shared/leadCards";
import { leadReplyText, readLeadReply } from "@t3tools/shared/leadReader";
import { describe, expect, it } from "vite-plus/test";

import {
  beforeAfterPair,
  pullRequestAction,
  pullRequestActionable,
  pullRequestLabel,
  reportViewer,
} from "./leadCards";

const extractLeadCards = (text: string) => {
  const reply = readLeadReply(text);
  return {
    cards: reply.parts.flatMap((part) => (part.kind === "card" ? [part.card] : [])),
    kinds: reply.parts.map((part) => part.kind),
    text: leadReplyText(reply),
  };
};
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

  it("shows malformed or unknown cards as plain words", () => {
    for (const body of [
      { type: "done" },
      { type: "needs_you", question: "Pick", options: [] },
      { type: "party" },
    ]) {
      const reply = `Hi\n\n${fence(body)}`;
      expect(extractLeadCards(reply)).toEqual({
        cards: [],
        kinds: ["text", "fallback"],
        text: "Hi",
      });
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
        { type: "stat", title: `${"x".repeat(79)}…`, items: [{ label: "A", value: "1" }] },
      ],
      [
        { type: "handoff", items: [{ agent: "bob", task: "Fix", threadId: "" }] },
        { type: "handoff", items: [{ agent: "bob", task: "Fix" }] },
      ],
    ] as const) {
      expect(extractLeadCards(fence(body)).cards, JSON.stringify(body)).toEqual([expected]);
    }
  });

  it("shows a card with a missing or bad required field as plain words", () => {
    for (const body of [
      { type: "done", pr: "https://github.com/o/r/pull/5" },
      { type: "done", result: "", link: "https://github.com/o/r/commit/abc" },
      { type: "needs_you", question: "Ship?", options: [], link: "https://github.com/o/r" },
      { type: "handoff", items: [{ agent: "bob", threadId: "t1" }] },
    ]) {
      const reply = `Hi\n\n${fence(body)}`;
      expect(extractLeadCards(reply), JSON.stringify(body)).toEqual({
        cards: [],
        kinds: ["text", "fallback"],
        text: "Hi",
      });
    }
    expect(decodeLeadCard("x")).toBeNull();
    expect(decodeLeadCard({ type: "party", pr: 1 })).toBeNull();
  });

  it("keeps a link only when it is an allowed page on github.com itself", () => {
    for (const link of [
      "https://github.com/o/r",
      "https://github.com/o/r/",
      "https://github.com/o/r/releases",
      "https://github.com/o/r/releases/tag/v0.5.11",
      "https://github.com/o/r/releases/tag/v1.0.0+build",
      "https://github.com/o/r/tags",
      "https://github.com/o/r/tree/release/1.0",
      "https://github.com/o/r/commit/0123456789abcdef",
      "https://github.com/o/r/commits/main",
      "https://github.com/o/r/actions/runs/46712345678",
      "https://github.com/o/r/pull/57",
      "https://github.com/o/r/issues/3",
      "https://github.com/o/r/compare/v1.0...v1.1",
    ]) {
      expect(extractLeadCards(fence({ type: "done", result: "ok", link })).cards, link).toEqual([
        { type: "done", result: "ok", link },
      ]);
    }
    for (const link of [
      // Scheme, host, port and credentials.
      "http://github.com/o/r/releases/tag/v1",
      "https://github.com.evil.com/o/r",
      "https://evil.com/github.com/o/r",
      "https://user:pw@github.com/o/r",
      "https://github.com:8443/o/r",
      "https://github.com:443/o/r",
      "https://GitHub.com/o/r",
      "https://gist.github.com/o/r",
      "javascript:alert(1)//https://github.com/o/r",
      "//github.com/o/r",
      // Dot segments, plain or encoded: the label would name one repo and the link open another.
      "https://github.com/YuvrajxGarg/harness/../../login/oauth/authorize",
      "https://github.com/o/r/./releases",
      "https://github.com/o/r/%2e%2e/%2E%2E/login",
      "https://github.com/o/r/tree/%2e%2e",
      "https://github.com/o/r/tree/.",
      "https://github.com/o/r/tree/a%2Fb",
      "https://github.com/o/r/tree/a%5Cb",
      "https://github.com/o/r//releases",
      // Query strings and fragments.
      "https://github.com/o/r?tab=readme",
      "https://github.com/o/r?",
      "https://github.com/o/r#readme",
      "https://github.com/o/r/actions/runs/467/job/1?pr=3#step:2:4",
      // Shapes outside the allowlist, release downloads among them.
      "https://github.com/o/r/releases/download/v1/app.dmg",
      "https://github.com/o/r/releases/latest",
      "https://github.com/o/r/releases/tag",
      "https://github.com/o/r/archive/refs/tags/v1.zip",
      "https://github.com/o/r/raw/main/x.sh",
      "https://github.com/o/r/blob/main/x.md",
      "https://github.com/o/r/wiki",
      "https://github.com/o/r/settings",
      "https://github.com/o/r/commit/xyz",
      "https://github.com/o/r/actions/runs/abc",
      "https://github.com/o/r/actions/runs/1/job/2",
      "https://github.com/o/r/pull/5/files",
      "https://github.com/o/r/issues/new",
      "https://github.com/o/r/tags/v1",
      "https://github.com/o",
      "https://github.com/o/r/<x>",
      "https://github.com/o/r/ x",
      // GitHub's own top-level pages.
      "https://github.com/login/oauth",
      "https://github.com/logout/x",
      "https://github.com/settings/tokens",
      "https://github.com/apps/x",
      "https://github.com/orgs/x",
      "https://github.com/marketplace/x",
      "https://github.com/Sponsors/x",
      "https://github.com/-o/r",
    ]) {
      expect(extractLeadCards(fence({ type: "done", result: "ok", link })).cards, link).toEqual([
        { type: "done", result: "ok" },
      ]);
    }
  });

  it("names what a GitHub link points at from plain text only", () => {
    const named = (url: string) => {
      const target = gitHubLinkTarget(url);
      return target === null ? null : `${target.kind}:${target.name ?? "-"}:${target.repo}`;
    };
    expect(named("https://github.com/YuvrajxGarg/vzn/releases/tag/v0.5.11")).toBe(
      "release:v0.5.11:YuvrajxGarg/vzn",
    );
    expect(named("https://github.com/o/r/releases")).toBe("releases:-:o/r");
    expect(named("https://github.com/o/r/commit/0123456789abcdef")).toBe("commit:0123456:o/r");
    expect(named("https://github.com/o/r/commits/main")).toBe("commits:main:o/r");
    expect(named("https://github.com/o/r/actions/runs/467123")).toBe("run:467123:o/r");
    expect(named("https://github.com/o/r/tree/release/1.0")).toBe("tree:release/1.0:o/r");
    expect(named("https://github.com/o/r/pull/57")).toBe("pull:57:o/r");
    expect(named("https://github.com/o/r/issues/3")).toBe("issue:3:o/r");
    expect(named("https://github.com/o/r")).toBe("repo:o/r:o/r");
    // Escaped or unusual text never reaches the label: a generic name instead.
    expect(named("https://github.com/o/r/releases/tag/v1%C3%A9")).toBe("release:-:o/r");
    expect(named("https://github.com/o/r/releases/tag/v1%41")).toBe("release:-:o/r");
    expect(named("https://github.com/o/r/releases/tag/v1.0.0+build")).toBe("release:-:o/r");
    expect(named("https://github.com/o/r/tree/%00")).toBeNull();
    // Bidi and other control characters never pass, escaped or not.
    expect(named("https://github.com/o/r/tree/%E2%80%AE")).toBeNull();
    expect(named("https://github.com/o/r/releases/tag/v1%E2%80%AEexe")).toBeNull();
    expect(named("https://github.com/o/r/releases/tag/v1\u202Eexe")).toBeNull();
    expect(named("https://github.com/o/r/tree/a%E2%80%8Bb")).toBeNull();
    expect(named("https://gitlab.com/o/r/commit/abc1234")).toBeNull();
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

  it("keeps a report whose file it cannot use, without the path", () => {
    for (const path of ["../a.md", "https://e.com/a.html", "//host/a.md", ""]) {
      const card = { type: "report", title: "T", summary: "S", path };
      expect(extractLeadCards(fence(card)).cards, path).toEqual([{ ...card, path: "" }]);
    }
  });

  it("opens a page in the artifact viewer and Markdown in the files viewer", () => {
    expect(reportViewer("r/a.html")).toBe("page");
    expect(reportViewer("r/a.HTM")).toBe("page");
    expect(reportViewer("r/a.md")).toBe("files");
  });
});

describe("review, release and screenshots cards", () => {
  const read = (body: unknown) => extractLeadCards(fence(body)).cards;
  const review = { type: "review", reviewer: "thanos", verdict: "changes", summary: "One issue." };
  const release = { type: "release", version: "0.5.12", state: "draft", summary: "Ready." };
  const shots = { type: "screenshots", items: [{ label: "Home", path: "reports/x.png" }] };

  it("reads full cards", () => {
    for (const card of [
      { ...review, threadId: "t", high: 0, medium: 1, low: 3, pr: "https://github.com/o/r/pull/7" },
      {
        ...release,
        changes: ["Faster"],
        link: "https://github.com/o/r/releases/tag/v0.5.12",
      },
      { ...shots, title: "Before and after", threadId: "t" },
    ]) {
      expect(read(card)).toEqual([card]);
    }
  });

  it("drops bad optional fields", () => {
    const bad = {
      ...review,
      threadId: "<b>",
      pr: "https://evil.example/o/r/pull/7",
    };
    expect(read(bad)).toEqual([review]);
    expect(read({ ...review, pr: "https://github.com/o/r/releases" })).toEqual([review]);
    expect(
      read({ ...release, changes: ["ok", "<b>", 4], link: "https://evil.example/releases" }),
    ).toEqual([{ ...release, changes: ["ok", "‹b›", "4"] }]);
    expect(read({ ...release, changes: "lots" })).toEqual([release]);
    const many = Array.from({ length: 9 }, (_, i) => `Change ${i}`);
    expect(read({ ...release, changes: many })).toEqual([
      { ...release, changes: many.slice(0, 6) },
    ]);
    expect(read({ ...shots, title: "x".repeat(99) })).toEqual([
      { ...shots, title: `${"x".repeat(79)}…` },
    ]);
  });

  it("shows a card with a bad required field as plain words", () => {
    for (const body of [
      { ...review, reviewer: undefined },
      { ...release, state: "shipped" },
      { ...release, version: "latest" },
      { ...shots, items: [] },
    ]) {
      expect(extractLeadCards(fence(body)).kinds, JSON.stringify(body)).toEqual(["fallback"]);
    }
  });

  it("keeps a screenshot whose path it cannot use, as a placeholder", () => {
    for (const path of [
      "../x.png",
      "a/../../x.png",
      "https://e.com/x.png",
      "data:image/png;base64,x.png",
      "//host/x.png",
    ]) {
      const items = [{ label: "A", path }, shots.items[0]];
      expect(read({ ...shots, items }), path).toEqual([
        { ...shots, items: [{ label: "A", path: "" }, shots.items[0]] },
      ]);
    }
    // A bad thread would otherwise show another checkout's file of the same name.
    expect(read({ ...shots, threadId: "<b>" })).toEqual([
      { type: "screenshots", items: [{ label: "Home", path: "" }] },
    ]);
  });

  it("shows no verdict on a review it cannot fully read", () => {
    const { verdict: _, ...neutral } = review;
    expect(read({ ...review, verdict: "approved" })).toEqual([neutral]);
    for (const key of ["high", "medium", "low"]) {
      for (const count of [-1, 1.5, 1e9, "many"]) {
        expect(read({ ...review, [key]: count }), `${key}: ${count}`).toEqual([neutral]);
      }
      expect(read({ ...review, [key]: "3" })).toEqual([{ ...review, [key]: 3 }]);
    }
    for (const extra of [{ High: 2 }, { critical: 1 }, { toString: 1 }, { findings: [] }]) {
      for (const card of read({ ...review, ...extra })) expect(card).not.toHaveProperty("verdict");
    }
  });

  it("refuses characters that hide or reorder text, but not joined emoji", () => {
    for (const hidden of ["\u202E", "\u2066", "\u200B", "\u200D", "\u0007", "\u0085"]) {
      const body = { ...review, summary: `One${hidden}issue` };
      expect(decodeLeadCard(body), JSON.stringify(hidden)).toBeNull();
      expect(read(body), JSON.stringify(hidden)).toEqual([{ ...review, summary: "Oneissue" }]);
    }
    const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    for (const summary of [
      // Tags that spell hidden text, off a flag, unfinished or for no real flag.
      "ok\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}",
      "\u{1F3F4}\u{E0068}\u{E0069}\u{E007F}",
      `${england}\u{E0041}`,
      // Joiners away from Persian letters, doubled, and bidi marks between them.
      "a\u200Cb",
      "می\u200C",
      "\u200Cمی",
      "می\u200C\u200Cخواهم",
      "می\u200Ca",
      "می\u061C\u200Cخواهم",
      "می\u200F\u200Cخواهم",
      "می\u202Eخواهم",
    ]) {
      expect(decodeLeadCard({ ...review, summary }), JSON.stringify(summary)).toBeNull();
    }
    for (const summary of ["می\u200Cخواهم", `For ${england} fans`]) {
      expect(read({ ...review, summary })).toEqual([{ ...review, summary }]);
    }
    const joined = { ...review, summary: "By 👩‍💻 and 👩🏽‍🚀 ❤️‍🔥" };
    expect(read(joined)).toEqual([joined]);
  });

  it("pairs exactly one before and one after, before first", () => {
    const [before, after, other] = ["Before", "AFTER", "Home"].map((label) => ({ label }));
    expect(beforeAfterPair([after!, before!])).toEqual([before, after]);
    expect(beforeAfterPair([before!, other!])).toBeNull();
    expect(beforeAfterPair([before!, after!, other!])).toBeNull();
  });
});
