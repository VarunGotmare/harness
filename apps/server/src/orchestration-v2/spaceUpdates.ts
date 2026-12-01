import type {
  OrchestrationV2Notification,
  OrchestrationV2ThreadShell,
  SpaceThreadUpdate,
} from "@t3tools/contracts";
import { isListedThreadLineage } from "@t3tools/contracts";

/** The tag VZN puts on a Space's orchestrator chat (apps/web/src/components/vzn/agents.ts). */
const SPACE_ORCHESTRATOR_TAG = "vzn:coordinator";
const SPACES_DIR = "spaces";
const DETAIL_MAX_LENGTH = 140;

type ShellFields = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "title"
  | "tags"
  | "lineage"
  | "status"
  | "lastError"
  | "pendingRuntimeRequest"
  | "latestVisibleMessage"
  | "archivedAt"
>;

export const isSpaceOrchestrator = (shell: Pick<ShellFields, "lineage" | "tags">) =>
  shell.lineage.parentThreadId === null && (shell.tags ?? []).includes(SPACE_ORCHESTRATOR_TAG);

/** True when a project is a Space's own folder, which VZN makes under `<projects>/spaces/`. */
export function isSpaceFolder(workspaceRoot: string, namedProjectsRoot: string) {
  const norm = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");
  return norm(workspaceRoot).startsWith(`${norm(namedProjectsRoot)}/${SPACES_DIR}/`);
}

/** Threads that report to the orchestrator: listed ones, not side chats, workflow steps or native subagents. */
export const relaysToSpace = (shell: Pick<ShellFields, "lineage" | "tags" | "archivedAt">) =>
  shell.archivedAt === null && isListedThreadLineage(shell.lineage) && !isSpaceOrchestrator(shell);

function oneLine(text: string | null | undefined): string | undefined {
  const line = text
    ?.split("\n")
    .map((part) =>
      part
        .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/, "")
        .replace(/\*\*|__|`/g, "")
        .trim(),
    )
    .find((part) => part.length > 0)
    ?.replace(/\s+/g, " ");
  if (line === undefined || line.length === 0) return undefined;
  return line.length <= DETAIL_MAX_LENGTH ? line : `${line.slice(0, DETAIL_MAX_LENGTH - 1)}…`;
}

/** Where a Space thread stands now, or null when it was stopped and has nothing to report. */
export function spaceThreadUpdate(shell: ShellFields): SpaceThreadUpdate | null {
  const base = { threadId: shell.id, title: shell.title.trim() || "Untitled thread" };
  const request = shell.pendingRuntimeRequest;
  if (request !== null && request.kind !== "dynamic_tool_call") {
    return {
      ...base,
      state: "needs_you",
      detail: request.kind === "user_input" ? "Asked a question" : "Waiting for approval",
    };
  }
  switch (shell.status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "waiting":
      return { ...base, state: "working" };
    case "failed": {
      const detail = oneLine(shell.lastError);
      return { ...base, state: "failed", ...(detail === undefined ? {} : { detail }) };
    }
    case "completed":
    case "idle": {
      const reply =
        shell.latestVisibleMessage?.role === "assistant" ? shell.latestVisibleMessage.text : null;
      const detail = oneLine(reply);
      return { ...base, state: "done", ...(detail === undefined ? {} : { detail }) };
    }
    default:
      return null;
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The card the person sees in the Space's main chat. */
export function spaceUpdateNotification(
  updates: ReadonlyArray<SpaceThreadUpdate>,
): OrchestrationV2Notification {
  const of = (state: SpaceThreadUpdate["state"]) => updates.filter((u) => u.state === state);
  const done = of("done");
  const needsYou = of("needs_you");
  const failed = of("failed");
  const reported = [...needsYou, ...failed, ...done];
  const parts = [
    needsYou.length > 0 ? `${count(needsYou.length, "waits", "wait")} for you` : null,
    failed.length > 0 ? `${failed.length} failed` : null,
    done.length > 0 ? `${done.length} in review` : null,
  ].filter((part): part is string => part !== null);
  const summary =
    reported.length === 1 && reported[0] !== undefined
      ? `“${reported[0].title}” ${
          reported[0].state === "done"
            ? "is ready for review"
            : reported[0].state === "failed"
              ? "failed"
              : "is waiting for you"
        }`
      : `Thread updates: ${parts.join(", ")}`;
  return {
    source: { kind: "space_threads", threads: updates },
    outcome: failed.length > 0 ? "failed" : needsYou.length > 0 ? "updated" : "completed",
    summary,
  };
}

const GROUPS: ReadonlyArray<readonly [SpaceThreadUpdate["state"], string]> = [
  ["needs_you", "Waiting for you"],
  ["failed", "Failed"],
  ["done", "In review"],
  ["working", "Still working"],
];

function groupedSections(updates: ReadonlyArray<SpaceThreadUpdate>): string {
  return GROUPS.flatMap(([state, heading]) => {
    const rows = updates.filter((update) => update.state === state);
    if (rows.length === 0) return [];
    return [
      `${heading}:\n${rows
        .map(
          (row) =>
            `- "${row.title}" (threadId ${row.threadId})${row.detail === undefined ? "" : `: ${row.detail}`}`,
        )
        .join("\n")}`,
    ];
  }).join("\n\n");
}

/** What the orchestrator reads on the wake that carries the card. */
export function spaceUpdateWakeText(updates: ReadonlyArray<SpaceThreadUpdate>): string {
  return [
    "Threads in this Space changed. The user already sees this update as a card in this chat, grouped the same way, with links to each thread:",
    groupedSections(updates),
    "Do not repeat the card. Read a thread with t3_thread_read when you need its details. If a thread asked a question you can answer from the task or the user's instructions, read and answer it with t3_pending_request (action read, then respond) and its threadId. If a result changes the plan, or the next step is clear, say so in one or two short sentences or start it. Anything only the user can decide stays with them: say so plainly in one line. If there is nothing to add, end your turn without any text.",
  ].join("\n\n");
}

/** The quiet row the person sees when the orchestrator is caught up after compacting. */
export function spaceRosterNotification(
  updates: ReadonlyArray<SpaceThreadUpdate>,
): OrchestrationV2Notification {
  return {
    source: { kind: "system" },
    outcome: "updated",
    summary: `Caught up on ${count(updates.length, "Space thread", "Space threads")} after compacting`,
  };
}

/** Compaction keeps only a summary, so the orchestrator hears where every thread stands again. */
export function spaceRosterWakeText(updates: ReadonlyArray<SpaceThreadUpdate>): string {
  return [
    "Your context was just compacted. These are the threads in this Space and where each stands now:",
    groupedSections(updates),
    "Use this list to keep track of them; read one with t3_thread_read when you need its details. The user does not need a reply: end your turn without any text unless something here needs action that you had planned.",
  ].join("\n\n");
}
