import { describe, expect, it } from "vite-plus/test";

import { leadBlocksToMarkdown } from "./leadBlocks.ts";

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
