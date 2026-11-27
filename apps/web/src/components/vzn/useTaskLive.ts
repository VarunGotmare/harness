import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import * as Option from "effect/Option";

import { useEnvironmentThread } from "../../state/threads";

export type LiveVerb =
  | "thinking"
  | "researching"
  | "writing"
  | "running"
  | "delegating"
  | "planning";

export interface TaskLive {
  readonly verb: LiveVerb;
  readonly detail: string;
  /** Plan steps done out of all, when the agent made a plan. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly runOrdinal: number | null;
  readonly tokens: number;
}

const firstLine = (text: string, max = 60) => {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

/** What a running task is doing right now, read from the latest item of its thread. */
function liveFromProjection(
  projection: OrchestrationV2ThreadProjection,
  gt: ReturnType<typeof useGT>,
): TaskLive {
  const items = projection.turnItems;
  const plan = items.findLast((item) => item.type === "todo_list");
  const progress =
    plan?.type === "todo_list" && plan.steps.length > 0
      ? {
          done: plan.steps.filter((step) => step.status === "completed").length,
          total: plan.steps.length,
        }
      : null;
  const runOrdinal = projection.runs.at(-1)?.ordinal ?? null;
  const tokens = projection.providerTurns.reduce(
    (sum, turn) => sum + (turn.tokenUsage?.outputTokens ?? 0) + (turn.tokenUsage?.inputTokens ?? 0),
    0,
  );
  const base = { progress, runOrdinal, tokens };
  const latest = items.findLast(
    (item) =>
      item.type !== "user_message" && item.type !== "checkpoint" && item.type !== "notification",
  );
  switch (latest?.type) {
    case "web_search": {
      const sources = latest.results?.length ?? 0;
      return {
        ...base,
        verb: "researching",
        detail:
          sources > 0
            ? gt("Searching the web · {count} sources", { count: sources })
            : gt("Searching the web"),
      };
    }
    case "file_search":
      return { ...base, verb: "researching", detail: gt("Reading the codebase") };
    case "file_change":
      return {
        ...base,
        verb: "writing",
        detail: gt("Editing {file}", { file: baseName(latest.fileName) }),
      };
    case "command_execution":
      return { ...base, verb: "running", detail: firstLine(latest.input) };
    case "subagent":
    case "thread_created":
      return { ...base, verb: "delegating", detail: gt("Coordinating the crew") };
    case "todo_list":
      return { ...base, verb: "planning", detail: gt("Planning the task") };
    case "assistant_message":
      return { ...base, verb: "writing", detail: gt("Writing the answer") };
    default:
      return { ...base, verb: "thinking", detail: gt("Thinking it through") };
  }
}

/** Subscribes to a task's thread only while it runs, so idle agents cost nothing. */
export function useTaskLive(thread: EnvironmentThreadShell | undefined, running: boolean) {
  const gt = useGT();
  const state = useEnvironmentThread(
    running && thread ? thread.environmentId : null,
    running && thread ? thread.id : null,
  );
  const projection = Option.getOrNull(state.data);
  return running && projection ? liveFromProjection(projection, gt) : null;
}

export function useLiveVerbLabel() {
  const gt = useGT();
  return (verb: LiveVerb) =>
    ({
      thinking: gt("Thinking"),
      researching: gt("Researching"),
      writing: gt("Writing"),
      running: gt("Running"),
      delegating: gt("Coordinating"),
      planning: gt("Planning"),
    })[verb];
}
