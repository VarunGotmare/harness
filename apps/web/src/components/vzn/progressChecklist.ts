import type {
  OrchestrationV2PlanStep,
  OrchestrationV2ProjectedTurnItem,
  RunId,
} from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";

/** The most checkpoints a fallback checklist shows; the newest is always one of them. */
export const MAX_PROGRESS_CHECKPOINTS = 6;
/** A run needs this many progress lines before its fallback checklist appears. */
const MIN_PROGRESS_CHECKPOINTS = 2;
const MAX_CHECKPOINT_LENGTH = 90;
const MIN_CHECKPOINT_WORDS = 3;

// Lines that say only that the agent is about to look or act, without naming a phase.
const FILLER =
  /^(?:(?:now|next|then|ok(?:ay)?|alright|great|good|first|let me|let's|i'll|i will|i'm going to)\b[\s,:]*)*(?:the\s+)?(?:check(?:ing)?|look(?:ing)?(?: at)?|read(?:ing)?|open(?:ing)?|search(?:ing)?|grep(?:ping)?|find(?:ing)?|edit(?:s|ing)?|run(?:ning)?|tr(?:y|ying)|view(?:ing)?|inspect(?:ing)?|list(?:ing)?|see)\b/i;
// Words that mark a phase change or a milestone, which make the best checkpoints.
const MILESTONE =
  /\b(?:done|finished|complete[sd]?|pass(?:es|ing|ed)?|green|works?|fixed|ready|landed|shipped|opened|pushed|merged)\b|;\s*now\b|\bnow (?:the|on to|for)\b|\b(?:server|web|client|ui|backend|frontend|tests?|pr)\b.*\b(?:side|part|done)\b/i;
const NEXT_PHASE = /^(?:now|next|then)\b/i;

/** The first sentence of a progress message, trimmed to fit one checklist row. */
export function checkpointText(text: string): string | null {
  const firstLine = text.trim().split(/\n/, 1)[0] ?? "";
  const plain = firstLine
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = (plain.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? plain).replace(/[.!?…:]+$/, "").trim();
  if (sentence.length === 0) return null;
  return sentence.length > MAX_CHECKPOINT_LENGTH
    ? `${sentence.slice(0, MAX_CHECKPOINT_LENGTH - 1).trimEnd()}…`
    : sentence;
}

function isFiller(text: string): boolean {
  return text.split(/\s+/).length < MIN_CHECKPOINT_WORDS || FILLER.test(text);
}

function checkpointScore(text: string): number {
  return (MILESTONE.test(text) ? 2 : 0) + (NEXT_PHASE.test(text) ? 1 : 0);
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The important checkpoints among a run's progress lines, oldest first: filler, very short and
 * repeated lines drop out, and when more remain than fit, the newest stays and the earlier ones
 * that name a phase or milestone win the other places.
 */
export function selectProgressCheckpoints(lines: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const line of lines) {
    const text = checkpointText(line);
    if (text === null) continue;
    const key = normalize(text);
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
  }
  // The newest line is what the agent is doing now, so it stays even when it reads like filler.
  const latest = kept.at(-1);
  if (latest === undefined) return [];
  const earlier = kept.slice(0, -1).filter((text) => !isFiller(text));
  if (earlier.length + 1 <= MAX_PROGRESS_CHECKPOINTS) return [...earlier, latest];
  const room = MAX_PROGRESS_CHECKPOINTS - 1;
  const chosen = new Set(
    earlier
      .map((text, index) => ({ index, score: checkpointScore(text) }))
      // Higher score first; among equals, later lines show more of the run's progress.
      .sort((a, b) => b.score - a.score || b.index - a.index)
      .slice(0, room)
      .map((pick) => pick.index),
  );
  return [...earlier.filter((_, index) => chosen.has(index)), latest];
}

/** A fallback checklist from progress lines: earlier ones done, the newest running until the end. */
export function progressChecklistSteps(
  lines: ReadonlyArray<string>,
  finished: boolean,
): ReadonlyArray<OrchestrationV2PlanStep> {
  const checkpoints = selectProgressCheckpoints(lines);
  if (checkpoints.length < MIN_PROGRESS_CHECKPOINTS) return [];
  return checkpoints.map((text, index) => ({
    id: `progress:${index}`,
    text,
    status: finished || index < checkpoints.length - 1 ? "completed" : "running",
  }));
}

/**
 * A run's progress lines: the assistant's short messages that came before more of its work. The
 * closing reply has nothing after it, so it never counts.
 */
export function runProgressLines(
  timelineEntries: ReadonlyArray<TimelineEntry>,
  runId: RunId,
): ReadonlyArray<string> {
  const lines: string[] = [];
  let pending: string | null = null;
  for (const entry of timelineEntries) {
    if (entry.kind === "message") {
      if (entry.message.runId !== runId || entry.message.role !== "assistant") continue;
      if (pending !== null) lines.push(pending);
      pending = entry.message.text.trim().length > 0 ? entry.message.text : null;
      continue;
    }
    if (entry.kind === "work" && entry.entry.runId === runId && pending !== null) {
      lines.push(pending);
      pending = null;
    }
  }
  return lines;
}

export interface RunChecklist {
  /** The run's work items for the pinned card: commands, tests and its checklist. */
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  /** Steps built from progress lines, used only while the agent kept no task list of its own. */
  readonly fallbackSteps: ReadonlyArray<OrchestrationV2PlanStep>;
}

const EMPTY: RunChecklist = { items: [], fallbackSteps: [] };

interface CachedRunChecklist {
  readonly finished: boolean;
  readonly lines: ReadonlyArray<string>;
  readonly value: RunChecklist;
}

// One entry per run, so a re-render with the same timeline hands the card the same arrays.
const runChecklistCache = new Map<string, CachedRunChecklist>();
const RUN_CHECKLIST_CACHE_LIMIT = 32;

const sameList = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * The checklist the composer's pinned card shows for a run. The agent's own task list always wins;
 * without one, its progress lines stand in once there are two of them.
 */
export function deriveRunChecklist(
  timelineEntries: ReadonlyArray<TimelineEntry>,
  runId: RunId | null,
  finished: boolean,
): RunChecklist {
  if (runId === null) return EMPTY;
  const items = timelineEntries.flatMap((entry) =>
    entry.kind === "work" && entry.entry.runId === runId && entry.entry.projectedItem !== undefined
      ? [entry.entry.projectedItem]
      : [],
  );
  const hasTaskList = items.some(
    (projected) => projected.item.type === "todo_list" && projected.item.steps.length > 0,
  );
  const lines = hasTaskList ? [] : runProgressLines(timelineEntries, runId);
  const cached = runChecklistCache.get(runId);
  if (
    cached !== undefined &&
    cached.finished === finished &&
    sameList(cached.value.items, items) &&
    sameList(cached.lines, lines)
  ) {
    return cached.value;
  }
  const value: RunChecklist = {
    items,
    fallbackSteps: hasTaskList ? [] : progressChecklistSteps(lines, finished),
  };
  runChecklistCache.delete(runId);
  runChecklistCache.set(runId, { finished, lines, value });
  if (runChecklistCache.size > RUN_CHECKLIST_CACHE_LIMIT) {
    const oldest = runChecklistCache.keys().next().value;
    if (oldest !== undefined) runChecklistCache.delete(oldest);
  }
  return value;
}
