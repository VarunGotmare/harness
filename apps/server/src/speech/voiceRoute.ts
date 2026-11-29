import type { EnvironmentVoiceRouteRequest, EnvironmentVoiceRouteResult } from "@t3tools/contracts";

/** Asks for the place, the agent and the message a spoken popup command means. */
export function buildVoiceRoutePrompt(input: EnvironmentVoiceRouteRequest) {
  const places = input.places.map((place) => `${place.id} | ${place.kind} | ${place.name}`);
  const agents = input.agents.map((agent) => `${agent.name} | ${agent.label}`);
  const fixed =
    input.fixedPlaceId === undefined
      ? ""
      : input.places.some((place) => place.id === input.fixedPlaceId)
        ? `\nThe person already chose the place "${input.fixedPlaceId}". Use it as "place".`
        : `\nThe person already chose a new chat. Use null as "place".`;
  return `Someone spoke a command into the quick voice popup of VZN, a desktop app where they chat with Claude Code. Work out where it goes and what to post there.

<places>
id | kind | name
${places.join("\n") || "(none)"}
</places>

<agents>
name | label
${agents.join("\n") || "(none)"}
</agents>

<command>
${input.text}
</command>

Decide:
1. "place": the id of the place they want this to go to or happen in, matched loosely by meaning ("my second brain" means "second_brain", "the habit tracker space" means "habit-tracker"). Use null when they name no place. A space is a team of agents on a project; a project is a folder of chats; a chat is one conversation.${fixed}
2. "agent": the name of the agent they ask to do it ("ask Scout to...", "@forge ..."), or null.
3. "message": exactly what to post in that place, as the person would have typed it there themselves.
   - Remove the routing words: "open X", "go to X", "send this to X", "in the X space", "ask Scout to", "there".
   - When they ask to deliver something ("send a link", "post this note: ...", "tell them ..."), the message is that thing itself, not a request to send it. For "send a random link" write one real, working link, e.g. https://en.wikipedia.org/wiki/Special:Random.
   - When it is a task or question for the assistant there, write it as a clear instruction in their voice, keeping their wording and details. Do not add anything they did not ask for.

Reply with one line of JSON and nothing else:
{"place": "<id>" or null, "agent": "<name>" or null, "message": "<text>"}`;
}

/** Reads the model's JSON reply; anything that is not a known place or agent becomes null. */
export function parseVoiceRouteReply(
  reply: string,
  input: EnvironmentVoiceRouteRequest,
): EnvironmentVoiceRouteResult {
  const json = /\{[\s\S]*\}/.exec(reply)?.[0];
  let parsed: { place?: unknown; agent?: unknown; message?: unknown } = {};
  try {
    parsed = json ? (JSON.parse(json) as typeof parsed) : {};
  } catch {
    parsed = {};
  }
  const placeId =
    input.fixedPlaceId ??
    (typeof parsed.place === "string" && input.places.some((place) => place.id === parsed.place)
      ? parsed.place
      : null);
  const agent =
    typeof parsed.agent === "string"
      ? (input.agents.find(
          (candidate) =>
            candidate.name === parsed.agent ||
            candidate.label.toLowerCase() === String(parsed.agent).toLowerCase(),
        )?.name ?? null)
      : null;
  const message =
    typeof parsed.message === "string" && parsed.message.trim()
      ? parsed.message.trim()
      : input.text.trim();
  return { placeId, agent, message };
}
