/**
 * Where a prompt from the voice popup goes. The user names the destination in the prompt itself
 * ("ask Scout in the habit-tracker space to…"); anything unnamed starts a new chat with no project.
 */

export type VoiceTargetKind = "space" | "project" | "chat";

export interface VoiceCandidate {
  readonly key: string;
  readonly name: string;
}

export interface VoiceRouteCatalog {
  readonly spaces: ReadonlyArray<VoiceCandidate>;
  readonly projects: ReadonlyArray<VoiceCandidate>;
  readonly chats: ReadonlyArray<VoiceCandidate>;
  /** `name` is the agent file name (`scout`), `label` how it is shown (`Scout`). */
  readonly agents: ReadonlyArray<{ readonly name: string; readonly label: string }>;
}

export type VoiceTarget =
  | { readonly kind: "new-chat" }
  | { readonly kind: VoiceTargetKind; readonly key: string; readonly name: string };

export interface VoiceRoute {
  readonly target: VoiceTarget;
  readonly agent: { readonly name: string; readonly label: string } | null;
  /** The prompt with the routing words taken out, or the whole prompt when nothing was. */
  readonly prompt: string;
}

const KIND_WORDS: Record<VoiceTargetKind, ReadonlyArray<string>> = {
  space: ["space"],
  project: ["project", "folder", "repo", "repository"],
  chat: ["chat", "thread", "conversation"],
};

const PREPOSITION = String.raw`(?:in|inside|into|on|to|for|within|from|under|over to|send (?:it |this )?to)`;
const ARTICLE = String.raw`(?:the |my |our )?`;
const ASK_VERB = String.raw`(?:ask|tell|have|get|let|use|with|hey|ping)`;

/** Lowercase words, so `habit_tracker`, `Habit-Tracker` and `habit tracker` all match. */
function normalizeName(text: string) {
  return text
    .toLowerCase()
    .replace(/^\s*\[[^\]]*\]\s*/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A name as a pattern that accepts spaces, hyphens, underscores or dots between its words. */
function namePattern(name: string) {
  const words = normalizeName(name).split(" ").filter(Boolean);
  if (words.length === 0) return null;
  return words.map(escapeRegex).join(String.raw`[\s\-_.]*`);
}

interface Hit {
  readonly kind: VoiceTargetKind;
  readonly candidate: VoiceCandidate;
  readonly start: number;
  readonly end: number;
  readonly score: number;
}

function findNamed(
  text: string,
  kind: VoiceTargetKind,
  candidates: ReadonlyArray<VoiceCandidate>,
): Hit[] {
  const hits: Hit[] = [];
  for (const candidate of candidates) {
    const pattern = namePattern(candidate.name);
    if (!pattern) continue;
    // A chat title is matched whole; one-word chat titles ("Notes") are too common to trust.
    if (kind === "chat" && normalizeName(candidate.name).split(" ").length < 2) continue;
    const match = new RegExp(String.raw`(?<![\p{L}\p{N}])${pattern}(?![\p{L}\p{N}])`, "iu").exec(
      text,
    );
    if (!match) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    const kindNamed = KIND_WORDS[kind].some(
      (word) =>
        new RegExp(String.raw`^\s*${word}s?\b`, "i").test(after) ||
        new RegExp(String.raw`\b${word}\s+(?:called |named )?$`, "i").test(before),
    );
    const preposition = new RegExp(String.raw`\b${PREPOSITION}\s+${ARTICLE}$`, "i").test(before);
    // A bare name is often what the prompt is about ("open my second brain and…"), not where
    // it should run, so it only routes after "in/to/on…", with its kind, or as a leading label.
    const label = atSentenceStart(text.slice(0, match.index)) && /^\s*[,:]/.test(after);
    if (!preposition && !kindNamed && !label) continue;
    // Longer names are less likely to be an accident; naming the kind settles a tie.
    const score = match[0].length + (kindNamed ? 100 : 0) + (preposition ? 10 : 0);
    hits.push({ kind, candidate, start: match.index, end: match.index + match[0].length, score });
  }
  return hits;
}

// Space before project before chat when nothing else tells them apart: a Space is usually named
// after its folder, and asking "in habit-tracker" most likely means its orchestrator.
const KIND_RANK: Record<VoiceTargetKind, number> = { space: 3, project: 2, chat: 1 };

function bestTarget(text: string, catalog: VoiceRouteCatalog) {
  const hits = [
    ...findNamed(text, "space", catalog.spaces),
    ...findNamed(text, "project", catalog.projects),
    ...findNamed(text, "chat", catalog.chats),
  ];
  return (
    hits.toSorted((a, b) => b.score - a.score || KIND_RANK[b.kind] - KIND_RANK[a.kind])[0] ?? null
  );
}

function findAgent(text: string, agents: VoiceRouteCatalog["agents"]) {
  let best: { agent: VoiceRouteCatalog["agents"][number]; start: number; end: number } | null =
    null;
  for (const agent of agents) {
    for (const name of new Set([agent.label, agent.name])) {
      const pattern = namePattern(name);
      if (!pattern) continue;
      const match = new RegExp(
        String.raw`(?:@${pattern}\b|(?<![\p{L}\p{N}])${pattern}(?![\p{L}\p{N}]))`,
        "iu",
      ).exec(text);
      if (!match) continue;
      // A bare word only counts with an ask ("ask scout", "scout should", "@scout"), so an agent
      // named like an everyday word doesn't hijack prompts that merely mention it.
      const before = text.slice(Math.max(0, match.index - 20), match.index);
      const after = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
      const asked =
        match[0].startsWith("@") ||
        new RegExp(String.raw`\b${ASK_VERB}\s+(?:agent\s+)?$`, "i").test(before) ||
        /^\s*(?:agent\s+)?(?:should|to|can|could|will|please|,|:)/i.test(after) ||
        /\bagent\s+$/i.test(before) ||
        /^\s*agent\b/i.test(after);
      if (asked && (!best || match[0].length > best.end - best.start)) {
        best = { agent, start: match.index, end: match.index + match[0].length };
      }
    }
  }
  return best;
}

const atSentenceStart = (before: string) => /^\s*(?:(?:hey|ok|okay)\s+vzn[\s,]*)?$/i.test(before);

/** Takes "in the X space" / "ask Scout to" out of the prompt, leaving what to do. */
function stripRouting(
  text: string,
  spans: ReadonlyArray<{ start: number; end: number; kind: "agent" | VoiceTargetKind }>,
) {
  let out = text;
  let stripped = false;
  const agentEnds = spans.filter((span) => span.kind === "agent").map((span) => span.end);
  for (const span of spans.toSorted((a, b) => b.start - a.start)) {
    let start = span.start;
    let end = span.end;
    const before = out.slice(0, start);
    const after = out.slice(end);
    if (span.kind === "agent") {
      const lead = new RegExp(
        String.raw`(?:\b${ASK_VERB}\s+(?:the\s+)?(?:agent\s+)?|\bagent\s+)$`,
        "i",
      ).exec(before);
      if (lead) start -= lead[0].length;
      // A name in the middle of a sentence is part of what to do ("compare Scout's notes").
      if (!lead && !atSentenceStart(out.slice(0, start)) && !out.slice(start).startsWith("@"))
        continue;
      const tail = /^\s*(?:agent\b)?\s*(?:to|should|can you|could you|please|,|:)?\s*/i.exec(after);
      if (tail) end += tail[0].length;
    } else {
      const kindWords = KIND_WORDS[span.kind].join("|");
      const lead = new RegExp(
        String.raw`\b${PREPOSITION}\s+${ARTICLE}(?:(?:${kindWords})\s+(?:called\s+|named\s+)?)?$`,
        "i",
      ).exec(before);
      // Only a whole "in the X space" clause (or a leading "X:" label) comes out, and only where
      // removing it leaves a sentence: at the start or end, set off by a comma, or right after
      // "ask Scout". "Open my second brain and…" keeps its words.
      const label = atSentenceStart(before) && /^\s*[,:]/.test(after);
      if (!lead && !label) continue;
      if (lead) start -= lead[0].length;
      const tail = new RegExp(String.raw`^\s*(?:(?:${kindWords})s?\b)?\s*(?:,|:)?`, "i").exec(
        after,
      );
      if (tail) end += tail[0].length;
      const rest = out.slice(end);
      const removable =
        atSentenceStart(out.slice(0, start)) ||
        /^\s*(?:[.!?]\s*)?$/.test(rest) ||
        /[,:]\s*$/.test(out.slice(span.end, end)) ||
        agentEnds.some((agentEnd) => agentEnd <= start && out.slice(agentEnd, start).trim() === "");
      if (!removable) continue;
    }
    out = `${out.slice(0, start)} ${out.slice(end)}`;
    stripped = true;
  }
  if (!stripped) return text.trim();
  const cleaned = out
    .replace(/^\s*(?:hey|ok|okay)\s+vzn[\s,]*/i, "")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;-]+$/g, "")
    .replace(/^(?:to|and|then|please)\s+/i, "");
  if (cleaned.split(" ").filter(Boolean).length < 2) return text.trim();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function resolveVoiceRoute(text: string, catalog: VoiceRouteCatalog): VoiceRoute {
  const target = bestTarget(text, catalog);
  const agent = findAgent(text, catalog.agents);
  // The same words can't be both the agent and the place (an agent named like a project).
  const overlap = target && agent && agent.start < target.end && target.start < agent.end;
  const keptTarget = overlap ? null : target;
  const spans = [
    ...(keptTarget
      ? [{ start: keptTarget.start, end: keptTarget.end, kind: keptTarget.kind }]
      : []),
    ...(agent ? [{ start: agent.start, end: agent.end, kind: "agent" as const }] : []),
  ];
  return {
    target: keptTarget
      ? { kind: keptTarget.kind, key: keptTarget.candidate.key, name: keptTarget.candidate.name }
      : { kind: "new-chat" },
    agent: agent?.agent ?? null,
    prompt: spans.length ? stripRouting(text, spans) : text.trim(),
  };
}
