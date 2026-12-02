import { describe, expect, it } from "vite-plus/test";

import { leadBlocksToMarkdown, reportPathWithin } from "./leadBlocks.ts";
import { decodeLeadCard } from "./leadCards.ts";
import { isSafeReportPath } from "./leadPaths.ts";

const fence = (name: string, body: unknown) =>
  `\`\`\`${name}\n${typeof body === "string" ? body : JSON.stringify(body)}\n\`\`\``;

describe("leadBlocksToMarkdown", () => {
  it("turns a status block into a title, sections and one line per thread", () => {
    const text = `Here is where things stand.\n\n${fence("vzn-status", {
      summary: "One thing is moving.",
      threads: [
        { threadId: "a", state: "working", note: "building the Mac app" },
        { threadId: "b", state: "done", note: "PR merged" },
      ],
    })}`;
    expect(leadBlocksToMarkdown(text)).toBe(
      [
        "Here is where things stand.",
        "",
        "**2 threads**",
        "One thing is moving.",
        "",
        "**Still working**",
        "- building the Mac app",
        "",
        "**Done**",
        "- PR merged",
      ].join("\n"),
    );
  });

  it("turns each card into readable lines with its links", () => {
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", {
          type: "done",
          result: "Loader fixed",
          pr: "https://github.com/o/r/pull/57",
        }),
      ),
    ).toBe("✓ Loader fixed ([o/r#57](https://github.com/o/r/pull/57))");
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", { type: "handoff", items: [{ agent: "bob", task: "Fix it" }] }),
      ),
    ).toBe("**Handed off**\n- bob: Fix it");
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", { type: "needs_you", question: "Merge now?", options: ["Yes", "No"] }),
      ),
    ).toBe("**Needs you:** Merge now?\nYes · No");
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", { type: "stat", title: "Today", items: [{ label: "PRs", value: "3" }] }),
      ),
    ).toBe("**Today:** PRs **3**");
  });

  it("escapes markup and leaves unreadable blocks alone", () => {
    expect(
      leadBlocksToMarkdown(fence("vzn-card", { type: "done", result: "[x](javascript:1) <b>" })),
    ).toBe("✓ \\[x\\](javascript:1) b");
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", { type: "done", result: "ok", pr: "https://e.com/a)/pull/1" }),
      ),
    ).toBe("✓ ok");
    for (const block of [fence("vzn-card", "not json"), fence("vzn-card", { type: "party" })]) {
      expect(leadBlocksToMarkdown(block)).toBe(block);
    }
    expect(leadBlocksToMarkdown("plain reply")).toBe("plain reply");
  });
});

describe("decision cards", () => {
  const card = { type: "needs_you", question: "Which?", options: ["A", "B", "C", "D", "E", "F"] };

  it("keeps four options as buttons and the rest as text", () => {
    expect(decodeLeadCard(card)).toEqual({
      type: "needs_you",
      question: "Which?",
      options: ["A", "B", "C", "D"],
      moreOptions: ["E", "F"],
    });
    expect(decodeLeadCard({ ...card, options: ["A"], moreOptions: ["X"] })).toEqual({
      type: "needs_you",
      question: "Which?",
      options: ["A"],
    });
    expect(leadBlocksToMarkdown(fence("vzn-card", card))).toContain("A · B · C · D · E · F");
  });

  it("trims and drops bad extra options and shows long ones in full", () => {
    const long = "L".repeat(240);
    const options = ["A", "B", "C", "D", `  ${long} `, "", 7, "x\ny", "Z".repeat(241)];
    const decoded = decodeLeadCard({ ...card, options });
    expect(decoded).toMatchObject({ options: ["A", "B", "C", "D"], moreOptions: [long] });
    expect(leadBlocksToMarkdown(fence("vzn-card", { ...card, options }))).toContain(
      `A · B · C · D · ${long}`,
    );
  });

  it("shows what was picked on a pull request", () => {
    const done = fence("vzn-card", {
      type: "done",
      result: "Fixed.",
      pr: "https://github.com/o/r/pull/5",
    }).replace("```vzn", "``` vzn");
    expect(
      leadBlocksToMarkdown(
        done,
        undefined,
        new Map([
          [0, 0],
          [100, 0],
        ]),
      ),
    ).toMatch(/Fixed\..*\n✓ You chose: Review\n✓ You chose: Merge$/);
  });

  it("shows the choice on the card it was made on", () => {
    const text = [fence("vzn-card", card), fence("vzn-card", card)].join("\n\n");
    expect(leadBlocksToMarkdown(text, undefined, new Map([[1, 2]]))).toBe(
      "**Needs you:** Which?\nA · B · C · D · E · F\n\n**Needs you:** Which?\n✓ You chose: C",
    );
  });
});

describe("report cards", () => {
  it("reads as a title, a line and the file's path", () => {
    expect(
      leadBlocksToMarkdown(
        fence("vzn-card", {
          type: "report",
          title: "Security audit",
          summary: "Two medium issues, no blockers.",
          path: "reports/audit.md",
        }),
      ),
    ).toBe("**📄 Security audit:** Two medium issues, no blockers.\n`reports/audit.md`");
  });

  it("accepts only .md or .html paths inside the folder", () => {
    for (const path of ["reports/a.md", "./a.html", "a.HTM", "/work/space/r/b.md"]) {
      expect(isSafeReportPath(path)).toBe(true);
    }
    for (const path of [
      "../secrets.md",
      "reports/../../etc/x.md",
      "file:///etc/passwd.md",
      "javascript:alert(1).html",
      "https://evil.example/x.html",
      "//evil.example/x.md",
      "~/notes.md",
      "C:\\x.md",
      "a\\..\\b.md",
      "report.pdf",
      "a`b.md",
      " a.md",
      "a\nb.md",
      "",
    ]) {
      expect(isSafeReportPath(path), path).toBe(false);
    }
    const bad = fence("vzn-card", { type: "report", title: "T", summary: "S", path: "../x.md" });
    expect(leadBlocksToMarkdown(bad)).toBe(bad);
  });

  it("resolves a path against the project folder", () => {
    expect(reportPathWithin("./reports/a.md", "/work/space")).toBe("reports/a.md");
    expect(reportPathWithin("/work/space/reports/a.html", "/work/space/")).toBe("reports/a.html");
    expect(reportPathWithin("/work/spaceship/a.md", "/work/space")).toBeNull();
    expect(reportPathWithin("/elsewhere/a.md", "/work/space")).toBeNull();
    expect(reportPathWithin("/work/space/a.md", null)).toBeNull();
  });
});

describe("review, release and screenshots cards", () => {
  const read = (card: unknown) => leadBlocksToMarkdown(fence("vzn-card", card));

  it("read as plain lines with their links", () => {
    expect(
      read({
        type: "review",
        reviewer: "thanos",
        verdict: "approve",
        summary: "Safe to ship.",
        high: 0,
        medium: 1,
        low: 3,
        pr: "https://github.com/o/r/pull/7",
      }),
    ).toBe(
      "Agent review, not a GitHub approval\n**thanos: Looks good**\nSafe to ship.\n0 high · 1 medium · 3 low · [o/r#7](https://github.com/o/r/pull/7)",
    );
    expect(
      read({
        type: "release",
        version: "0.5.12",
        state: "published",
        summary: "It is out.",
        changes: ["Faster", "*Bold*"],
        link: "https://github.com/o/r/releases/tag/v0.5.12",
      }),
    ).toBe(
      "Reported by the agent\n**Release 0.5.12: Published**\nIt is out.\n- Faster\n- \\*Bold\\*\n\n[Open release](https://github.com/o/r/releases/tag/v0.5.12)",
    );
    expect(
      read({
        type: "screenshots",
        title: "Home page",
        items: [
          { label: "Before", path: "reports/x.png" },
          { label: "After", path: "reports/y.png" },
        ],
      }),
    ).toBe("**Home page**\n- Before: `reports/x.png`\n- After: `reports/y.png`");
  });

  it("follow the web card's link rules and strip hidden characters", () => {
    const review = { type: "review", reviewer: "a", verdict: "approve", summary: "Ok." };
    expect(
      read({ ...review, threadId: "<b>", pr: "https://github.com/o/../pull/7" }),
    ).not.toContain("github.com");
    expect(read({ type: "done", result: "a\u202Eb\u200Bc" })).toBe("✓ abc");
    const flag = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    const result = `می\u200Cخواهم ${flag}`;
    expect(read({ type: "done", result })).toBe(`✓ ${result}`);
    // Cut inside the flag: none of its hidden parts stay.
    expect(read({ type: "done", result: `${"a".repeat(236)}${flag}` })).toBe(
      `✓ ${"a".repeat(236)}\u{1F3F4}`,
    );
  });

  it("leave out links to anywhere but github.com, and keep unsafe cards as they were", () => {
    const review = { type: "review", reviewer: "a", verdict: "blocked", summary: "No." };
    expect(read({ ...review, pr: "https://evil.example/o/r/pull/7" })).toBe(
      "Agent review, not a GitHub approval\n**a: Blocked**\nNo.",
    );
    expect(
      read({
        type: "release",
        version: "1",
        state: "failed",
        summary: "No.",
        link: "https://github.com.evil.example/o/r/releases/tag/v1",
      }),
    ).toBe("Reported by the agent\n**Release 1: Failed**\nNo.");
    for (const bad of [
      { ...review, verdict: "toString" },
      { ...review, high: -1 },
      { ...review, High: 2 },
      { ...review, critical: 1 },
      { ...review, summary: "a\u202Eb" },
      { type: "release", version: "latest", state: "draft", summary: "x" },
      { type: "screenshots", items: [{ label: "A", path: "../x.png" }] },
    ]) {
      expect(read(bad)).toBe(fence("vzn-card", bad));
    }
  });
});

describe("update cards and the fields beside them", () => {
  const read = (body: object) => leadBlocksToMarkdown(fence("vzn-card", body));
  const update = { type: "update", kind: "fix", text: "Fixed a test" };

  it("read as text and never as raw JSON", () => {
    expect(read({ ...update, pr: "https://github.com/o/r/pull/7" })).toContain("Fixed a test");
    for (const bad of [
      { ...update, kind: "merged" },
      { ...update, state: "merged" },
      { ...update, text: "x".repeat(500) },
      { type: "update" },
    ]) {
      const text = read(bad);
      expect(text).not.toMatch(/[{}]|vzn-card/);
      expect(text).not.toBe("");
    }
  });

  it("drop a bad commit or bad steps but keep the card", () => {
    const review = { type: "review", reviewer: "a", verdict: "approve", summary: "Fine." };
    expect(read({ ...review, head: "not-a-sha" })).toBe(read(review));
    const release = { type: "release", version: "1.0", state: "draft", summary: "Draft." };
    const step = { id: "checks", state: "done" };
    expect(read({ ...release, steps: [step, step] })).toBe(read(release));
    expect(read({ ...release, steps: [step] })).not.toBe(read(release));
  });
});
