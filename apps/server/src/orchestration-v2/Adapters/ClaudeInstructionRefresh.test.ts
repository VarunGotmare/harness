import { describe, expect, it } from "vite-plus/test";

import {
  INSTRUCTION_NOTE_TAG,
  instructionDigests,
  instructionRefresh,
} from "./ClaudeInstructionRefresh.ts";

const LEAD_V1 = "Reply in short paragraphs.";
const LEAD_V2 = "Reply in 1-3 sentences plus vzn-card blocks.";
const sections = (lead: string, memory = "- uses pnpm") => [
  { key: "tasks", text: "Keep a task list." },
  { key: "lead", text: lead },
  { key: "project", text: `Project memory:\n${memory}` },
];

describe("instructionRefresh", () => {
  it("sends nothing when the session already has every current section", () => {
    const current = sections(LEAD_V2);
    const digests = instructionDigests(current);
    expect(instructionRefresh({ current, seen: digests, systemPrompt: digests })).toEqual({
      note: null,
      seenAfter: digests,
    });
  });

  it("sends only the sections an app update changed, once", () => {
    const before = instructionDigests(sections(LEAD_V1));
    const current = sections(LEAD_V2);
    // A resumed session: its new system prompt is current, but its history follows the old block.
    const first = instructionRefresh({
      current,
      seen: before,
      systemPrompt: instructionDigests(current),
    });
    expect(first.note).toContain(`<${INSTRUCTION_NOTE_TAG}>`);
    expect(first.note).toContain(LEAD_V2);
    expect(first.note).not.toContain("Keep a task list.");
    expect(first.note).not.toContain("uses pnpm");
    const next = instructionRefresh({
      current,
      seen: first.seenAfter,
      systemPrompt: instructionDigests(current),
    });
    expect(next.note).toBeNull();
  });

  it("brings a live process up to date when memory changes under it", () => {
    const opened = instructionDigests(sections(LEAD_V2));
    const current = sections(LEAD_V2, "- uses pnpm\n- ships from main");
    const { note } = instructionRefresh({ current, seen: opened, systemPrompt: opened });
    expect(note).toContain("ships from main");
    expect(note).not.toContain(LEAD_V2);
  });

  it("says which sections no longer apply", () => {
    const before = instructionDigests(sections(LEAD_V2));
    const current = sections(LEAD_V2).filter((section) => section.key !== "lead");
    const { note } = instructionRefresh({
      current,
      seen: before,
      systemPrompt: instructionDigests(current),
    });
    expect(note).toContain("No longer applies: Lead replies and cards.");
  });

  it("points a chat from before the record at its system prompt without repeating it", () => {
    const current = sections(LEAD_V2);
    const { note, seenAfter } = instructionRefresh({
      current,
      seen: undefined,
      systemPrompt: instructionDigests(current),
    });
    expect(note).toContain("Your system prompt holds the current version of:");
    expect(note).toContain("Lead replies and cards");
    expect(note).not.toContain(LEAD_V2);
    expect(seenAfter).toEqual(instructionDigests(current));
  });
});
