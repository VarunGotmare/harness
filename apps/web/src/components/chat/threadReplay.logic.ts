import type {
  MessageId,
  OrchestrationV2ProjectedTurnItem,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";

import type { ToolCallDiffTarget } from "../../diffPanelStore";
import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { TurnDiffSummary } from "../../types";

export type ReplayStepKind =
  | "prompt"
  | "reply"
  | "thinking"
  | "command"
  | "edit"
  | "tool"
  | "plan"
  | "error"
  | "info";

export interface ReplayFileEdit {
  readonly path: string;
  readonly additions: number | null;
  readonly deletions: number | null;
}

export interface ReplayStep {
  readonly id: string;
  readonly kind: ReplayStepKind;
  readonly createdAt: string;
  readonly runId: RunId | null;
  /** 1-based turn this step belongs to, or null for work outside a turn. */
  readonly turn: number | null;
  /** Server-authored tool label; null where the replay names the step by its kind. */
  readonly title: string | null;
  readonly body: string | null;
  readonly command: string | null;
  readonly output: string | null;
  readonly files: ReadonlyArray<ReplayFileEdit>;
  readonly patch: string | null;
  readonly toolDiff: ToolCallDiffTarget | null;
  /** Set when the command's output stayed on the server and must be fetched to show. */
  readonly outputRef: ToolCallDiffTarget | null;
  /** The chat message row nearest this step, so the chat can scroll to it. */
  readonly revealMessageId: MessageId | null;
  readonly failed: boolean;
}

export interface ReplayTurn {
  readonly runId: RunId;
  readonly turn: number;
  readonly firstStep: number;
  readonly lastStep: number;
  readonly userMessageId: MessageId | null;
  /** The last completed reply, which is what a fork branches from. */
  readonly forkSource: { readonly sourceThreadId: ThreadId; readonly runId: RunId } | null;
  readonly checkpoint: TurnDiffSummary | null;
}

export interface ThreadReplay {
  readonly steps: ReadonlyArray<ReplayStep>;
  readonly turns: ReadonlyArray<ReplayTurn>;
}

const MAX_TEXT = 4000;

function clip(text: string | null | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > MAX_TEXT ? `${trimmed.slice(0, MAX_TEXT)}…` : trimmed;
}

const MAX_DIFF_LINES = 400;

/** A unified-style hunk from recorded before and after text, for edits that carry no patch. */
export function linePatch(before: string | undefined, after: string | undefined): string | null {
  if (before === undefined && after === undefined) return null;
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null;
  // Longest common subsequence over lines; edits are small, so the quadratic table is fine.
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push(` ${a[i]}`);
      i += 1;
      j += 1;
    } else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
      lines.push(`+${b[j]}`);
      j += 1;
    } else {
      lines.push(`-${a[i]}`);
      i += 1;
    }
  }
  return lines.length === 0 ? null : lines.join("\n");
}

function humanize(type: string): string {
  const words = type.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function workStep(
  entry: WorkLogEntry,
): Omit<ReplayStep, "id" | "createdAt" | "turn" | "revealMessageId"> {
  const item = entry.projectedItem?.item ?? entry.structuredPayload;
  const failed =
    entry.tone === "error" ||
    entry.toolLifecycleStatus === "failed" ||
    (item?.type === "command_execution" && item.exitCode !== undefined && item.exitCode !== 0);
  const base = {
    runId: entry.runId ?? null,
    title: entry.toolTitle ?? entry.label,
    body: clip(entry.detail),
    command: entry.command ?? null,
    output: null as string | null,
    files: (entry.changedFiles ?? []).map((path) => ({ path, additions: null, deletions: null })),
    patch: null as string | null,
    toolDiff: null as ToolCallDiffTarget | null,
    outputRef: null as ToolCallDiffTarget | null,
    failed,
  };
  if (item?.type === "file_change") {
    const paths =
      item.changes !== undefined && item.changes.length > 0
        ? item.changes.map((change) => change.path)
        : [item.fileName];
    return {
      ...base,
      kind: "edit",
      files: paths.map((path, index) => ({
        path,
        additions: index === 0 ? (item.additions ?? null) : null,
        deletions: index === 0 ? (item.deletions ?? null) : null,
      })),
      patch: clip(item.diffStr) ?? linePatch(item.oldStr, item.newStr),
      toolDiff:
        entry.projectedItem === undefined
          ? null
          : {
              threadId: entry.projectedItem.sourceThreadId,
              itemId: entry.projectedItem.sourceItemId,
              revision: turnItemDetailRevision(item),
            },
    };
  }
  if (item?.type === "command_execution") {
    return {
      ...base,
      kind: "command",
      command: entry.command ?? item.input,
      output: clip(item.output),
      outputRef:
        item.outputOmitted === true && entry.projectedItem !== undefined
          ? {
              threadId: entry.projectedItem.sourceThreadId,
              itemId: entry.projectedItem.sourceItemId,
              revision: turnItemDetailRevision(item),
            }
          : null,
    };
  }
  if (entry.tone === "thinking") return { ...base, kind: "thinking" };
  if (entry.tone === "error") return { ...base, kind: "error" };
  if (base.files.length > 0) return { ...base, kind: "edit" };
  if (entry.tone === "tool") return { ...base, kind: base.command ? "command" : "tool" };
  return { ...base, kind: "info" };
}

function entryRunId(entry: TimelineEntry): RunId | null {
  switch (entry.kind) {
    case "message":
      return entry.message.runId;
    case "work":
      return entry.entry.runId ?? null;
    case "proposed-plan":
      return entry.proposedPlan.runId;
    case "html-render":
    case "sent-message":
    case "mcp-app":
      return entry.runId;
    case "event":
      return entry.projectedItem.item.runId;
  }
}

function eventTitle(projected: OrchestrationV2ProjectedTurnItem): string {
  return humanize(projected.item.type);
}

/**
 * Flattens a thread's timeline into ordered replay steps, grouped by turn. Steps carry only what
 * the replay shows, so scrubbing stays cheap however long the thread is.
 */
export function deriveThreadReplay(input: {
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly checkpoints: ReadonlyArray<TurnDiffSummary>;
}): ThreadReplay {
  const checkpointByRun = new Map(input.checkpoints.map((summary) => [summary.runId, summary]));
  const steps: ReplayStep[] = [];
  const turns: Array<{
    runId: RunId;
    turn: number;
    firstStep: number;
    lastStep: number;
    userMessageId: MessageId | null;
    forkSource: ReplayTurn["forkSource"];
  }> = [];
  const turnByRun = new Map<RunId, (typeof turns)[number]>();
  let lastMessageId: MessageId | null = null;

  for (const entry of input.entries) {
    const runId = entryRunId(entry);
    let turn: (typeof turns)[number] | undefined;
    if (runId !== null) {
      turn = turnByRun.get(runId);
      if (turn === undefined) {
        turn = {
          runId,
          turn: turns.length + 1,
          firstStep: steps.length,
          lastStep: steps.length,
          userMessageId: null,
          forkSource: null,
        };
        turns.push(turn);
        turnByRun.set(runId, turn);
      }
    }

    let step: Omit<ReplayStep, "id" | "createdAt" | "turn" | "revealMessageId"> | null = null;
    switch (entry.kind) {
      case "message": {
        const { message } = entry;
        lastMessageId = message.id;
        if (message.role === "user" && turn && turn.userMessageId === null) {
          turn.userMessageId = message.id;
        }
        const projected = entry.projectedItem;
        if (
          message.role === "assistant" &&
          turn &&
          projected?.item.type === "assistant_message" &&
          projected.item.status === "completed"
        ) {
          turn.forkSource = { sourceThreadId: projected.sourceThreadId, runId: turn.runId };
        }
        step = {
          kind:
            message.role === "user" ? "prompt" : message.role === "assistant" ? "reply" : "info",
          runId: message.runId,
          title: null,
          body: clip(message.text),
          command: null,
          output: null,
          files: [],
          patch: null,
          toolDiff: null,
          outputRef: null,
          failed: false,
        };
        break;
      }
      case "work":
        step = workStep(entry.entry);
        break;
      case "proposed-plan":
        step = {
          kind: "plan",
          runId,
          title: null,
          body: clip(entry.proposedPlan.planMarkdown),
          command: null,
          output: null,
          files: [],
          patch: null,
          toolDiff: null,
          outputRef: null,
          failed: false,
        };
        break;
      case "sent-message":
        step = {
          kind: "info",
          runId,
          title: null,
          body: clip(entry.text),
          command: null,
          output: null,
          files: [],
          patch: null,
          toolDiff: null,
          outputRef: null,
          failed: false,
        };
        break;
      case "event":
        step = {
          kind: entry.projectedItem.item.type === "error" ? "error" : "info",
          runId,
          title: eventTitle(entry.projectedItem),
          body: null,
          command: null,
          output: null,
          files: [],
          patch: null,
          toolDiff: null,
          outputRef: null,
          failed: entry.projectedItem.item.type === "error",
        };
        break;
      case "html-render":
      case "mcp-app":
        break;
    }
    if (step === null) continue;
    if (turn) turn.lastStep = steps.length;
    steps.push({
      ...step,
      id: entry.id,
      createdAt: entry.createdAt,
      turn: turn?.turn ?? null,
      revealMessageId: (turn?.userMessageId ?? lastMessageId) as MessageId | null,
    });
  }

  return {
    steps,
    turns: turns.map((turn) => ({ ...turn, checkpoint: checkpointByRun.get(turn.runId) ?? null })),
  };
}

/** Every file edited from the first step through `index`, newest edit first. */
export function filesTouchedThrough(
  steps: ReadonlyArray<ReplayStep>,
  index: number,
): ReadonlyArray<{ readonly path: string; readonly edits: number; readonly lastStep: number }> {
  const byPath = new Map<string, { path: string; edits: number; lastStep: number }>();
  for (let cursor = 0; cursor <= index && cursor < steps.length; cursor += 1) {
    for (const file of steps[cursor]!.files) {
      const existing = byPath.get(file.path);
      if (existing) {
        existing.edits += 1;
        existing.lastStep = cursor;
      } else {
        byPath.set(file.path, { path: file.path, edits: 1, lastStep: cursor });
      }
    }
  }
  return [...byPath.values()].toSorted((a, b) => b.lastStep - a.lastStep);
}

export function formatReplayElapsed(fromIso: string, toIso: string): string {
  const ms = Math.max(0, Date.parse(toIso) - Date.parse(fromIso));
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => value.toString().padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}
