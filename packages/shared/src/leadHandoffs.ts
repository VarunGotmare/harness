import { LEAD_CARD_LIMITS, type LeadCard } from "./leadCards.ts";
import { stripHiddenCharacters } from "./leadPaths.ts";
import { readLeadReply } from "./leadReader.ts";

export type HandoffCard = Extract<LeadCard, { type: "handoff" }>;

/** A task VZN recorded a run handing to an agent with `delegate_task`. */
export interface RecordedHandoff {
  readonly runId: string | null;
  readonly title: string | null;
  readonly prompt: string;
  readonly childThreadId: string | null;
}

/** A timeline's replies and delegated tasks, in order. */
export type HandoffTimelineEntry =
  | {
      readonly kind: "reply";
      readonly runId: string | null;
      /** Null for words outside the thread's own replies, such as send_to_user text. */
      readonly messageId: string | null;
      readonly text: string;
    }
  | { readonly kind: "task"; readonly task: RecordedHandoff };

const L = LEAD_CARD_LIMITS.handoff;

function oneLine(value: string, max: number): string {
  const line = stripHiddenCharacters(value.replace(/\s+/g, " "))
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

function handoffItem(task: RecordedHandoff): HandoffCard["items"][number] {
  const named = /^\[([^\]]+)\]\s*(\S[\s\S]*)$/.exec(task.title?.trim() ?? "");
  return {
    agent: oneLine(named?.[1] ?? "", L.agent) || "Agent",
    task: oneLine(named?.[2] ?? (task.title?.trim() || task.prompt), L.task) || "Task",
    ...(task.childThreadId === null || task.childThreadId.length > 200
      ? {}
      : { threadId: task.childThreadId }),
  };
}

/** The handed-off tasks a run's replies left out, as the card they owed; null when none. */
export function missingHandoffCard(
  tasks: ReadonlyArray<RecordedHandoff>,
  replies: ReadonlyArray<string>,
): HandoffCard | null {
  if (tasks.length === 0) return null;
  const posted = replies.flatMap((reply) =>
    reply.includes("handoff")
      ? readLeadReply(reply).parts.flatMap((part) =>
          part.kind === "card" && part.card.type === "handoff" ? part.card.items : [],
        )
      : [],
  );
  let missing = tasks.map(handoffItem);
  // An exact thread first, so a vaguer item can't use up another item's task.
  const vague = posted.filter((item) => {
    if (item.threadId === undefined) return true;
    const left = missing.filter((task) => task.threadId !== item.threadId);
    const found = left.length < missing.length;
    missing = left;
    return !found && !tasks.some((task) => task.childThreadId === item.threadId);
  });
  for (const item of vague) {
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const at = missing.findIndex((task) => same(task.task, item.task));
    const match = at >= 0 ? at : missing.findIndex((task) => same(task.agent, item.agent));
    if (match >= 0) missing.splice(match, 1);
  }
  return missing.length === 0 ? null : { type: "handoff", items: missing.slice(0, L.items) };
}

/** By the id of each run's last reply, the handoff card VZN shows because the agent did not. */
export function missingHandoffCards(
  entries: ReadonlyArray<HandoffTimelineEntry>,
): ReadonlyMap<string, HandoffCard> {
  const runs = new Map<
    string,
    { tasks: RecordedHandoff[]; replies: string[]; last: string | null }
  >();
  for (const entry of entries) {
    const runId = entry.kind === "task" ? entry.task.runId : entry.runId;
    if (runId === null) continue;
    const run = runs.get(runId) ?? { tasks: [], replies: [], last: null };
    runs.set(runId, run);
    if (entry.kind === "task") run.tasks.push(entry.task);
    else {
      run.replies.push(entry.text);
      run.last = entry.messageId ?? run.last;
    }
  }
  const cards = new Map<string, HandoffCard>();
  for (const { tasks, replies, last } of runs.values()) {
    const card = last === null ? null : missingHandoffCard(tasks, replies);
    if (last !== null && card !== null) cards.set(last, card);
  }
  return cards;
}
