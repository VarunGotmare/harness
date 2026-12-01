// @effect-diagnostics-next-line nodeBuiltinImport:off -- A synchronous digest of each instruction section.
import * as NodeCrypto from "node:crypto";

import {
  VZN_INSTRUCTION_SECTION_TITLES,
  type VznInstructionSection,
} from "../../claudeAgents/ClaudeAgentFiles.ts";

/**
 * Keeps an open thread on VZN's current instructions: a session records a digest per section it
 * was given, and its next turn carries only the sections that changed since, once, as a hidden
 * note. A live process never sees a new system prompt, and a long chat follows its own history.
 */

export type InstructionDigests = ReadonlyMap<string, string>;

export function instructionDigests(
  sections: ReadonlyArray<VznInstructionSection>,
): InstructionDigests {
  return new Map(
    sections.map((section) => [
      section.key,
      NodeCrypto.createHash("sha256").update(section.text).digest("base64url"),
    ]),
  );
}

const titleOf = (key: string) => VZN_INSTRUCTION_SECTION_TITLES[key] ?? key;

export const INSTRUCTION_NOTE_TAG = "vzn_instructions_update";

/**
 * The note a turn's prompt carries, and what the session knows once it lands. `seen` is undefined
 * for a chat from before this record; `systemPrompt` is what the live process's prompt holds.
 */
export function instructionRefresh(input: {
  readonly current: ReadonlyArray<VznInstructionSection>;
  readonly seen: InstructionDigests | undefined;
  readonly systemPrompt: InstructionDigests;
}): { readonly note: string | null; readonly seenAfter: InstructionDigests } {
  const currentDigests = instructionDigests(input.current);
  // Without a record, the session holds at least what its system prompt holds, but its history
  // may follow older instructions, so it hears that they changed.
  const unrecorded = input.seen === undefined;
  const seen = input.seen ?? input.systemPrompt;
  const changed = input.current.filter(
    (section) => seen.get(section.key) !== currentDigests.get(section.key),
  );
  const removed = [...seen.keys()].filter((key) => !currentDigests.has(key));
  if (!unrecorded && changed.length === 0 && removed.length === 0) {
    return { note: null, seenAfter: currentDigests };
  }
  const parts = [
    "VZN updated its instructions for this chat. Follow the current version from now on, even where your earlier replies here used an older format.",
  ];
  if (unrecorded) {
    const inPrompt = input.current
      .filter((section) => input.systemPrompt.get(section.key) === currentDigests.get(section.key))
      .map((section) => titleOf(section.key));
    if (inPrompt.length > 0) {
      parts.push(`Your system prompt holds the current version of: ${inPrompt.join(", ")}.`);
    }
  }
  for (const section of changed) {
    // A section the system prompt already holds is named above, not repeated.
    if (unrecorded && input.systemPrompt.get(section.key) === currentDigests.get(section.key)) {
      continue;
    }
    parts.push(`## ${titleOf(section.key)}\n${section.text}`);
  }
  if (removed.length > 0) {
    parts.push(`No longer applies: ${removed.map(titleOf).join(", ")}.`);
  }
  return {
    note: `<${INSTRUCTION_NOTE_TAG}>\n${parts.join("\n\n")}\n</${INSTRUCTION_NOTE_TAG}>`,
    seenAfter: currentDigests,
  };
}
