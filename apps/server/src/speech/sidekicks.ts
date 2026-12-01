import type { EnvironmentSidekicksRequest } from "@t3tools/contracts";

const SIDEKICKS_PER_AGENT = 3;

/**
 * Asks a small model to design three sidekicks for a crew agent: a name, a one-line role and a
 * pixel face in the app's face schema. The client checks the reply strictly and falls back to a
 * face derived from the parent's, so the prompt only has to make a good answer likely.
 */
export function buildSidekicksPrompt(input: EnvironmentSidekicksRequest) {
  const facts = [
    `Name: ${input.name}`,
    input.role ? `Role: ${input.role}` : null,
    input.description ? `What it does: ${input.description}` : null,
    input.color || input.hex
      ? `Colour: ${[input.color, input.hex].filter(Boolean).join(" ")}`
      : null,
    input.face ? `Its face, as JSON: ${input.face}` : null,
  ].filter((fact) => fact !== null);
  const avoid =
    input.avoid.length > 0
      ? `\nNever use these names, the crew has them: ${input.avoid.join(", ")}`
      : "";
  return `You design the sidekicks of an AI coding agent in a desktop app. Each agent is drawn as a small pixel face. When the agent starts a helper subagent, the helper takes a sidekick's name and face.

<agent>
${facts.join("\n")}
</agent>

Design ${SIDEKICKS_PER_AGENT} sidekicks for this agent. Rules:
- Each has an original, plain name of 1 or 2 words, at most 24 characters. No emoji, no quotes, no titles like "Junior".
- Never use the name of a real person or of a character from a film, show, comic or game.${avoid}
- Each has a one-line role (at most 60 characters) that helps this agent's work.
- Each has a face in the schema below. Keep the agent's palette family: the same colour, or skin, hair and accent tones close to the agent's. Give each a junior feel (a happier or younger look, no beard) and a distinct accessory or hat that differs from the agent's and from the other sidekicks'.
- Use only the fields and values the schema lists. Leave a field out rather than guess.

<face_schema>
${input.faceSchema}
</face_schema>

Return only a JSON array of ${SIDEKICKS_PER_AGENT} objects, each {"name": string, "role": string, "face": object}, nothing else.`;
}
