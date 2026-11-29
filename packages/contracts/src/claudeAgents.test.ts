import { describe, expect, it } from "vite-plus/test";

import { appendMemoryLine, hasMemoryLine, memoryLineText } from "./claudeAgents.ts";

describe("project memory lines", () => {
  it("appends a line as a list item and keeps what was there", () => {
    expect(appendMemoryLine("", "Use pnpm")).toBe("- Use pnpm\n");
    expect(appendMemoryLine("# Decisions\n- Use pnpm\n\n", "Deploy on Vercel")).toBe(
      "# Decisions\n- Use pnpm\n- Deploy on Vercel\n",
    );
  });

  it("skips a line that is already saved, ignoring case, markers and a final period", () => {
    const memory = "- Payments use Stripe Checkout.\n";
    expect(hasMemoryLine(memory, "payments use stripe checkout")).toBe(true);
    expect(appendMemoryLine(memory, "Payments use Stripe Checkout")).toBe(memory);
    expect(appendMemoryLine(memory, "   ")).toBe(memory);
  });

  it("keeps a suggestion on one line", () => {
    expect(appendMemoryLine("", "Ship on\nFridays")).toBe("- Ship on Fridays\n");
    expect(memoryLineText("  1. First")).toBe("First");
  });
});
