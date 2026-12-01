import { MessageId, RunId, type OrchestrationV2PlanStep } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { TimelineEntry } from "../../session-logic";
import {
  countFoldSteps,
  deriveMessagesTimelineRows,
  deriveTestRunPlacements,
  timelineTurnFoldRunIdsByEntryId,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { taskChecklistStates, taskProgressSummary } from "./TaskProgressCard.logic";

const runId = RunId.make("turn-1");
const at = (seconds: number) => `2026-01-01T00:00:${String(seconds).padStart(2, "0")}Z`;

function user(id: string, seconds: number, run: RunId = runId): TimelineEntry {
  return {
    kind: "message",
    id,
    createdAt: at(seconds),
    message: {
      id: MessageId.make(id),
      role: "user",
      text: "Build it",
      runId: run,
      createdAt: at(seconds),
      updatedAt: at(seconds),
      streaming: false,
    },
  };
}

function assistant(
  id: string,
  seconds: number,
  options: { streaming?: boolean; run?: RunId } = {},
): TimelineEntry {
  return {
    kind: "message",
    id,
    createdAt: at(seconds),
    message: {
      id: MessageId.make(id),
      role: "assistant",
      text: `Message ${id}`,
      runId: options.run ?? runId,
      createdAt: at(seconds),
      updatedAt: at(seconds),
      streaming: options.streaming ?? false,
    },
  };
}

function tool(
  id: string,
  seconds: number,
  options: { running?: boolean; run?: RunId } = {},
): TimelineEntry {
  return {
    kind: "work",
    id,
    createdAt: at(seconds),
    entry: {
      id,
      runId: options.run ?? runId,
      createdAt: at(seconds),
      label: `Ran ${id}`,
      command: id,
      tone: "tool",
      toolLifecycleStatus: options.running ? "inProgress" : "completed",
    },
  };
}

function step(
  id: string,
  status: OrchestrationV2PlanStep["status"],
  text = `Step ${id}`,
): OrchestrationV2PlanStep {
  return { id, text, status };
}

function todo(
  id: string,
  seconds: number,
  steps: ReadonlyArray<OrchestrationV2PlanStep>,
  run: RunId = runId,
): TimelineEntry {
  return {
    kind: "work",
    id,
    createdAt: at(seconds),
    entry: {
      id,
      runId: run,
      createdAt: at(seconds),
      itemType: "todo_list",
      tone: "info",
      label: "Tasks",
      toolLifecycleStatus: "completed",
      // Only the todo fields the timeline reads; the rest of the projected item is irrelevant here.
      projectedItem: { item: { type: "todo_list", steps } } as never,
    },
  };
}

const running = {
  isWorking: true,
  runningRunId: runId,
  latestRun: { runId, status: "running" as const, startedAt: at(0), completedAt: null },
  activeTurnStartedAt: at(0),
  turnDiffSummaries: [],
  supportsConversationRollback: false,
};

const settled = {
  isWorking: false,
  latestRun: { runId, status: "completed" as const, startedAt: at(0), completedAt: at(30) },
  activeTurnStartedAt: null,
  turnDiffSummaries: [],
  supportsConversationRollback: false,
};

const ids = (rows: ReadonlyArray<MessagesTimelineRow>) => rows.map((row) => row.id);
const find = <K extends MessagesTimelineRow["kind"]>(
  rows: ReadonlyArray<MessagesTimelineRow>,
  kind: K,
) => rows.find((row): row is Extract<MessagesTimelineRow, { kind: K }> => row.kind === kind);

describe("turn folds count their steps", () => {
  it("adds the hidden tool calls to a settled turn's fold", () => {
    const rows = deriveMessagesTimelineRows({
      ...settled,
      timelineEntries: [
        user("prompt", 0),
        assistant("narration", 2),
        tool("a", 3),
        tool("b", 4),
        tool("c", 5),
        assistant("answer", 20),
      ],
    });
    expect(ids(rows)).toEqual(["prompt", "turn-fold:turn-1", "answer"]);
    expect(find(rows, "turn-fold")).toMatchObject({ label: "Worked for 30s", stepCount: 3 });
  });

  it("counts only work, not narration, reasoning, todos or compaction", () => {
    const entries = [
      assistant("narration", 1),
      tool("a", 2),
      {
        ...tool("thought", 3),
        entry: { ...(tool("thought", 3) as { entry: object }).entry, itemType: "reasoning" },
      } as TimelineEntry,
      todo("todo", 4, [step("1", "running")]),
      tool("b", 5),
    ];
    const hidden = new Set(entries.map((entry) => entry.id));
    expect(countFoldSteps(entries, hidden)).toBe(2);
    expect(countFoldSteps(entries, new Set(["a"]))).toBe(1);
  });
});

describe("collapsing a running turn", () => {
  const liveEntries = [
    user("prompt", 0),
    assistant("plan-note", 2),
    tool("read", 3),
    tool("grep", 4),
    assistant("progress-note", 6, { streaming: true }),
    tool("test", 7, { running: true }),
  ];

  it("folds finished work under the working row and keeps the latest note and live tool", () => {
    const rows = deriveMessagesTimelineRows({
      ...running,
      timelineEntries: liveEntries,
      collapseAgentWork: true,
    });
    expect(rows.some((row) => row.kind === "turn-fold")).toBe(false);
    expect(find(rows, "working")?.fold).toEqual({ runId, stepCount: 2, expanded: false });
    const shown = ids(rows);
    expect(shown).not.toContain("plan-note");
    expect(shown).not.toContain("read");
    expect(shown).not.toContain("grep");
    expect(shown).toContain("progress-note");
    expect(rows.some((row) => row.kind === "work-live")).toBe(true);
  });

  it("carries deferred work bodies on the working row so opening it loads them", () => {
    const deferred: TimelineEntry = {
      ...tool("old", 3),
      entry: {
        ...(tool("old", 3) as Extract<TimelineEntry, { kind: "work" }>).entry,
        projectedItem: {
          sourceItemId: "old-anchor",
          item: {
            type: "command_execution",
            deferredWork: { cursor: "old", itemCount: 40, lastOrdinal: 40 },
          },
        } as never,
      },
    } as TimelineEntry;
    const rows = deriveMessagesTimelineRows({
      ...running,
      timelineEntries: [
        user("prompt", 0),
        assistant("note", 1),
        deferred,
        assistant("latest", 5, { streaming: true }),
      ],
      collapseAgentWork: true,
    });
    expect(find(rows, "working")?.fold).toMatchObject({ deferredWorkItemIds: ["old-anchor"] });
    expect(rows.some((row) => row.kind === "turn-fold")).toBe(false);
  });

  it("opens the running fold when the user expands it", () => {
    const rows = deriveMessagesTimelineRows({
      ...running,
      timelineEntries: liveEntries,
      collapseAgentWork: true,
      expandedRunIds: new Set([runId]),
    });
    expect(find(rows, "working")?.fold).toEqual({ runId, stepCount: 2, expanded: true });
    expect(ids(rows)).toContain("plan-note");
  });

  it("leaves a running turn open unless collapsing is on", () => {
    const rows = deriveMessagesTimelineRows({ ...running, timelineEntries: liveEntries });
    expect(find(rows, "working")?.fold).toBeUndefined();
    expect(ids(rows)).toContain("plan-note");
  });

  it("does not fold before the agent has written anything", () => {
    const rows = deriveMessagesTimelineRows({
      ...running,
      timelineEntries: [user("prompt", 0), tool("read", 1), tool("ls", 2, { running: true })],
      collapseAgentWork: true,
    });
    expect(find(rows, "working")?.fold).toBeUndefined();
    expect(rows.some((row) => row.kind === "turn-fold")).toBe(false);
  });

  it("maps hidden running entries to their run so find can open them", () => {
    const byEntry = timelineTurnFoldRunIdsByEntryId({
      ...running,
      timelineEntries: liveEntries,
      collapseAgentWork: true,
    });
    expect(byEntry.get("read")).toBe(runId);
    expect(byEntry.get("progress-note")).toBeUndefined();
  });
});

describe("showing every step", () => {
  it("does not fold settled turns when collapsing is off", () => {
    const entries = [user("prompt", 0), assistant("note", 1), tool("a", 2), assistant("answer", 9)];
    const rows = deriveMessagesTimelineRows({
      ...settled,
      timelineEntries: entries,
      collapseAgentWork: false,
    });
    expect(rows.some((row) => row.kind === "turn-fold")).toBe(false);
    expect(ids(rows)).toContain("note");
    expect(
      timelineTurnFoldRunIdsByEntryId({
        ...settled,
        timelineEntries: entries,
        collapseAgentWork: false,
      }).size,
    ).toBe(0);
  });
});

describe("task progress", () => {
  const listed = [
    user("prompt", 0),
    assistant("first-line", 1),
    todo("todo-1", 2, [step("1", "running"), step("2", "pending")]),
    tool("a", 3),
    todo("todo-2", 4, [step("1", "completed"), step("2", "running")]),
  ];

  // The checklist shows once, in the card pinned above the composer.
  it("leaves no checklist in the transcript while the run works", () => {
    const rows = deriveMessagesTimelineRows({ ...running, timelineEntries: listed });
    expect(ids(rows).some((id) => id.startsWith("todo-"))).toBe(false);
    expect(rows.map((row) => row.kind)).not.toContain("task-progress");
  });

  it("leaves no checklist in the transcript after the run ends, in any view", () => {
    const timelineEntries = [...listed, assistant("summary", 20)];
    for (const toolCallVisibility of ["zen", undefined] as const) {
      const rows = deriveMessagesTimelineRows({
        ...settled,
        timelineEntries,
        collapseAgentWork: true,
        ...(toolCallVisibility === undefined ? {} : { toolCallVisibility }),
      });
      expect(ids(rows).some((id) => id.startsWith("todo-"))).toBe(false);
      expect(ids(rows).at(-1)).toBe("summary");
    }
  });

  it("summarises how far through the list the agent is", () => {
    expect(
      taskProgressSummary([step("1", "completed"), step("2", "pending"), step("3", "running")]),
    ).toEqual({ done: 1, total: 3, current: step("3", "running") });
    expect(taskProgressSummary([step("1", "completed"), step("2", "pending")]).current).toEqual(
      step("2", "pending"),
    );
    expect(taskProgressSummary([]).current).toBeUndefined();
  });

  it("marks done steps, the step the agent is on, and the rest", () => {
    expect(
      taskChecklistStates([
        step("1", "completed"),
        step("2", "running"),
        step("3", "pending"),
        step("4", "pending"),
      ]),
    ).toEqual(["done", "current", "pending", "pending"]);
    // With nothing running, the next pending step is the current one.
    expect(
      taskChecklistStates([step("1", "completed"), step("2", "pending"), step("3", "pending")]),
    ).toEqual(["done", "current", "pending"]);
    expect(taskChecklistStates([step("1", "completed")])).toEqual(["done"]);
  });
});

function testRun(
  id: string,
  seconds: number,
  output: string,
  options: { running?: boolean; run?: RunId } = {},
): TimelineEntry {
  const base = tool(id, seconds, options) as Extract<TimelineEntry, { kind: "work" }>;
  return {
    ...base,
    entry: {
      ...base.entry,
      itemType: "command_execution",
      // Only the command fields the test card reads.
      projectedItem: {
        sourceItemId: id,
        item: {
          type: "command_execution",
          status: options.running ? "running" : "completed",
          input: "export PATH=$HOME/bin:$PATH; cd apps/server && npx vp test run | tail -3",
          output,
          exitCode: 0,
        },
      } as never,
    },
  };
}

describe("test runs", () => {
  it("shows one row per turn for every test run, never a card per command", () => {
    const entries = [
      user("prompt", 0),
      assistant("first-line", 1),
      testRun("t1", 2, "19 passed | 2 failed"),
      tool("edit", 3),
      testRun("t2", 4, "20 passed | 1 failed"),
      testRun("t3", 5, "21 passed"),
      assistant("summary", 20),
    ];
    const rows = deriveMessagesTimelineRows({
      ...settled,
      timelineEntries: entries,
      collapseAgentWork: true,
    });
    const runs = rows.filter((row) => row.kind === "test-runs");
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: "test-runs:turn-1", active: false });
    expect(runs[0]?.kind === "test-runs" && runs[0].items.map((item) => item.sourceItemId)).toEqual(
      ["t1", "t2", "t3"],
    );
    expect(ids(rows)).not.toContain("t2");
    expect(ids(rows)).not.toContain("t3");
    expect(ids(rows)).toEqual(["prompt", "turn-fold:turn-1", "test-runs:turn-1", "summary"]);
  });

  it("keeps each turn's runs apart and updates the live one in place", () => {
    const olderRun = RunId.make("turn-0");
    const entries = [
      user("old-prompt", 0, olderRun),
      testRun("old", 1, "5 passed", { run: olderRun }),
      assistant("old-answer", 2, { run: olderRun }),
      user("prompt", 10),
      testRun("t1", 11, "1 failed"),
      testRun("t2", 12, "", { running: true }),
    ];
    expect([...deriveTestRunPlacements(entries).keys()]).toEqual(["old", "t1"]);
    const rows = deriveMessagesTimelineRows({ ...running, timelineEntries: entries });
    expect(find(rows, "test-runs")).toMatchObject({ id: "test-runs:turn-0", active: false });
    expect(rows.filter((row) => row.kind === "test-runs").at(-1)).toMatchObject({
      id: "test-runs:turn-1",
      active: true,
    });
  });
});
