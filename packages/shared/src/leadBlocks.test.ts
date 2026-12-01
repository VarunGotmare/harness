import { describe, expect, it } from "vite-plus/test";

import { isSafeReportPath, leadBlocksToMarkdown, reportPathWithin } from "./leadBlocks.ts";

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
