import type { EnvironmentHeroLinesRequest } from "@t3tools/contracts";

const MAX_WORDS = 8;
export const HERO_LINES_PER_BATCH = 8;
// Small models echo examples, so the parser drops these too.
const TONE = [
  "Sunday shipping? Bold.",
  "<agent>'s bored. Fix that.",
  "Back in <project>. Where were we?",
];

/** Asks a small model for a batch of short headline lines for an empty new chat. */
export function buildHeroLinesPrompt(input: EnvironmentHeroLinesRequest) {
  const facts = [
    input.you ? `Their name: ${input.you}` : "Their name is unknown; don't invent one.",
    `When: ${input.when}`,
    input.lead ? `Lead agent: ${input.lead}` : null,
    input.crew.length > 0 ? `Other agents on their crew: ${input.crew.join(", ")}` : null,
    input.project ? `Current project: ${input.project}` : "No project picked (a scratch chat).",
    input.recent.length > 0 ? `Their latest chats: ${input.recent.join(" | ")}` : null,
  ].filter((fact) => fact !== null);
  const avoid =
    input.avoid.length > 0
      ? `\n\nAlready used, don't repeat these or their jokes:\n${input.avoid.map((line) => `- ${line}`).join("\n")}`
      : "";
  return `You write the one-line headline above the empty message box of a coding app, where someone is about to start a chat with their AI coding agents.

<context>
${facts.join("\n")}
</context>

Write ${HERO_LINES_PER_BATCH} different headlines. Rules:
- Hard limit: ${MAX_WORDS} words each. Most should be 3 to 6 words.
- Mix it up: a couple of warm greetings, a few dry or playful quips, some that nod to an agent, the project or one recent chat by name.
- Only use the facts above. Never invent progress, status, versions, bugs or plans.
- Use names exactly as written, their name in at most a third of the lines. Call agents by name, never "he" or "she".
- No emoji, no hashtags, no quotes, no exclamation marks, nothing cheesy like "Let's dive in".
- Each line invites them to start: a question or a nudge.

The tone, never to be copied: ${TONE.map((line) => `"${line}"`).join(" / ")}${avoid}

Return only the lines, one per line, nothing else.`;
}

/** Keeps the usable lines from the reply: trimmed, unnumbered, short, and not repeated. */
export function parseHeroLinesReply(reply: string, avoid: ReadonlyArray<string> = []) {
  const seen = new Set([...avoid, ...TONE].map((line) => line.toLowerCase()));
  const lines: string[] = [];
  for (const raw of reply.split("\n")) {
    const line = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s*/, "")
      .replace(/^["“'](.*)["”']$/, "$1")
      .trim();
    const words = line.split(/\s+/).length;
    if (line.length === 0 || line.includes("<") || line.length > 80 || words > MAX_WORDS + 2)
      continue;
    if (seen.has(line.toLowerCase())) continue;
    seen.add(line.toLowerCase());
    lines.push(line);
  }
  return lines.slice(0, HERO_LINES_PER_BATCH);
}
