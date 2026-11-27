import { describe, expect, it } from "vitest";

import { parseClaudeAgentFile, renderClaudeAgentFile } from "./ClaudeAgentFiles.ts";

describe("Claude agent files", () => {
  it("round-trips VZN fields and keeps keys VZN does not manage", () => {
    const existing = "---\nname: scout\ndescription: old\nmcpServers: [docs]\n---\n\nOld prompt\n";
    const contents = renderClaudeAgentFile(
      {
        name: "scout",
        description: "Researches the web.",
        prompt: "You are Scout.",
        model: "sonnet",
        color: "blue",
        face: "grin",
        role: "Researcher",
        lead: false,
      },
      existing,
    );
    expect(contents).toContain("mcpServers:");
    expect(contents).not.toContain("lead:");
    expect(parseClaudeAgentFile(contents, "/a/scout.md", "scout")).toEqual({
      name: "scout",
      description: "Researches the web.",
      prompt: "You are Scout.",
      model: "sonnet",
      color: "blue",
      face: "grin",
      role: "Researcher",
      filePath: "/a/scout.md",
    });
  });

  it("skips files whose name Claude Code would reject", () => {
    expect(parseClaudeAgentFile("---\nname: Not Valid\n---\nx", "/a/x.md", "x")).toBeNull();
  });

  it("falls back to the file name when the frontmatter has none", () => {
    expect(parseClaudeAgentFile("Just a prompt", "/a/helper.md", "helper")?.name).toBe("helper");
  });
});
