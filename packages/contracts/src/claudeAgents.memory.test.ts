import { describe, expect, it } from "vite-plus/test";

import { editMemoryLine } from "./claudeAgents.ts";

describe("editMemoryLine", () => {
  const memory = "# Rules\n- One\n- Two\n- One\n";

  it("changes the line it was given, keeping its marker and the rest", () => {
    expect(editMemoryLine(memory, { line: "- One", index: 3, text: "Uno\nmore" })).toBe(
      "# Rules\n- One\n- Two\n- Uno more\n",
    );
    expect(editMemoryLine(memory, { line: "# Rules", index: 0, text: "House rules" })).toBe(
      "# House rules\n- One\n- Two\n- One\n",
    );
  });

  it("finds the line again when the file moved under it", () => {
    expect(editMemoryLine(`- New\n${memory}`, { line: "- Two", index: 2, text: null })).toBe(
      "- New\n# Rules\n- One\n- One\n",
    );
  });

  it("refuses a line that is gone", () => {
    expect(editMemoryLine(memory, { line: "- Three", index: 2, text: "3" })).toBeNull();
    expect(editMemoryLine(memory, { line: "- Two", index: 2, text: "  " })).toBeNull();
  });
});
