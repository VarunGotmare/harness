/** What a new chat's headline can name: you, your crew, and the project you're in. */
export interface HeroContext {
  readonly you: string | null;
  readonly lead: string | null;
  readonly crew: ReadonlyArray<string>;
  readonly project: string | null;
  readonly hour: number;
}

type Translate = (text: string, vars?: Record<string, string>) => string;
type Line = (
  ctx: HeroContext,
  gt: Translate,
  pick: (list: ReadonlyArray<string>) => string,
) => string | null;

function partOfDay(hour: number) {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "late";
}

const GREETINGS: ReadonlyArray<Line> = [
  ({ you, hour }, gt) => {
    const part = partOfDay(hour);
    if (you) {
      if (part === "morning") return gt("Morning, {you}. What are we shipping?", { you });
      if (part === "afternoon") return gt("Afternoon, {you}. What's next?", { you });
      if (part === "evening") return gt("Evening, {you}. One more thing?", { you });
      return gt("Up late, {you}? Let's make it count.", { you });
    }
    if (part === "morning") return gt("Morning. What are we shipping?");
    if (part === "afternoon") return gt("Afternoon. What's next?");
    if (part === "evening") return gt("Evening. One more thing?");
    return gt("Up late? Let's make it count.");
  },
  ({ you }, gt) =>
    you ? gt("What are we building today, {you}?", { you }) : gt("What are we building today?"),
  ({ you }, gt) => (you ? gt("Your move, {you}.", { you }) : gt("Your move.")),
];

const CREW: ReadonlyArray<Line> = [
  ({ lead, you }, gt) =>
    !lead
      ? null
      : you
        ? gt("{lead} is on deck. Where do we start, {you}?", { lead, you })
        : gt("{lead} is on deck. Where do we start?", { lead }),
  ({ lead }, gt) => (lead ? gt("{lead} is waiting on your orders.", { lead }) : null),
  ({ lead }, gt) => (lead ? gt("Point {lead} at a problem.", { lead }) : null),
  ({ crew }, gt, pick) =>
    crew.length === 0 ? null : gt("{agent} is itching for a task.", { agent: pick(crew) }),
  ({ crew, you }, gt, pick) =>
    crew.length === 0
      ? null
      : you
        ? gt("{agent} has coffee. You bring the ideas, {you}.", { agent: pick(crew), you })
        : gt("{agent} has coffee. You bring the ideas.", { agent: pick(crew) }),
  ({ crew, lead }, gt) =>
    lead && crew.length > 0 ? gt("The crew's assembled. What's the mission?") : null,
];

const PROJECT: ReadonlyArray<Line> = [
  ({ project }, gt) => (project ? gt("What should we build in {project}?", { project }) : null),
  ({ project, you }, gt) =>
    !project
      ? null
      : you
        ? gt("Back in {project}, {you}. Where were we?", { project, you })
        : gt("Back in {project}. Where were we?", { project }),
];

/** Every line the headline rotates through, interleaving greetings, the crew and the project. */
export function heroLines(ctx: HeroContext, gt: Translate, seed: number): ReadonlyArray<string> {
  let next = seed;
  const pick = (list: ReadonlyArray<string>) => {
    next = (next * 9301 + 49297) % 233280;
    return list[next % list.length]!;
  };
  const groups = [GREETINGS, CREW, PROJECT].map((group) =>
    group.map((line) => line(ctx, gt, pick)).filter((line): line is string => line !== null),
  );
  const lines: string[] = [];
  for (let index = 0; groups.some((group) => index < group.length); index++) {
    for (const group of groups) {
      const line = group[index];
      if (line !== undefined) lines.push(line);
    }
  }
  return lines;
}

/** Splits a line around the names in it, so each name can be drawn as a highlight. */
export function nameRuns(
  line: string,
  names: ReadonlyArray<string>,
): ReadonlyArray<{ readonly text: string; readonly name: boolean; readonly id: string }> {
  const wanted = names
    .filter((name) => name.trim().length > 0)
    .toSorted((a, b) => b.length - a.length);
  const runs: { text: string; name: boolean; id: string }[] = [];
  let rest = line;
  while (rest.length > 0) {
    let best: { at: number; name: string } | null = null;
    for (const name of wanted) {
      const at = rest.indexOf(name);
      if (at !== -1 && (best === null || at < best.at)) best = { at, name };
    }
    if (best === null) {
      runs.push({ text: rest, name: false, id: `${runs.length}` });
      break;
    }
    if (best.at > 0) runs.push({ text: rest.slice(0, best.at), name: false, id: `${runs.length}` });
    runs.push({ text: best.name, name: true, id: `${runs.length}` });
    rest = rest.slice(best.at + best.name.length);
  }
  return runs;
}

/** The line as words to animate in order; each name stays one word, spaces ride with the word before. */
export function heroWords(runs: ReturnType<typeof nameRuns>) {
  const words = runs.flatMap((run) =>
    run.name
      ? [{ text: run.text, name: true }]
      : (run.text.match(/\s*\S+\s*|\s+/g) ?? []).map((text) => ({ text, name: false })),
  );
  return words.map((word, index) => ({ ...word, index, id: `${index}:${word.text}` }));
}
