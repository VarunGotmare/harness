import { RunId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import {
  MAX_PROGRESS_CHECKPOINTS,
  checkpointText,
  deriveRunChecklist,
  progressChecklistSteps,
  runProgressLines,
  selectProgressCheckpoints,
} from "./progressChecklist";

const RUN = RunId.make("run-1");
const OTHER_RUN = RunId.make("run-0");
let sequence = 0;

const say = (text: string, runId: RunId = RUN): TimelineEntry =>
  ({
    id: `message-${++sequence}`,
    kind: "message",
    createdAt: "2026-12-02T00:00:00.000Z",
    message: { id: `m-${sequence}`, role: "assistant", text, runId, streaming: false },
  }) as unknown as TimelineEntry;

const work = (item: OrchestrationV2TurnItem, runId: RunId = RUN): TimelineEntry => {
  const id = `work-${++sequence}`;
  return {
    id,
    kind: "work",
    createdAt: "2026-12-02T00:00:00.000Z",
    entry: {
      id,
      createdAt: "2026-12-02T00:00:00.000Z",
      runId,
      label: "",
      tone: "tool",
      projectedItem: { sourceItemId: id, sourceThreadId: "thread", item },
    },
  } as unknown as TimelineEntry;
};

const command = () =>
  ({ type: "command_execution", status: "completed", input: "ls" }) as OrchestrationV2TurnItem;
const todo = (steps: ReadonlyArray<{ id: string; text: string; status: string }>) =>
  ({ type: "todo_list", status: "completed", steps }) as unknown as OrchestrationV2TurnItem;

describe("checkpointText", () => {
  it("keeps the first sentence of the first line, without markdown", () => {
    expect(checkpointText("**Server side done**; now the web side. Then tests.\nMore")).toBe(
      "Server side done; now the web side",
    );
    expect(checkpointText("   ")).toBeNull();
  });
});

describe("selectProgressCheckpoints", () => {
  it("drops filler, very short and repeated lines but keeps the newest", () => {
    expect(
      selectProgressCheckpoints([
        "Tracing where the banner reads its state.",
        "Now the edits.",
        "Checking the reducer.",
        "Ok.",
        "Tracing where the banner reads its state.",
        "Writing the server guards for resolved threads.",
        "Checking types.",
      ]),
    ).toEqual([
      "Tracing where the banner reads its state",
      "Writing the server guards for resolved threads",
      "Checking types",
    ]);
  });

  it("keeps a run of 20+ progress lines to at most six, preferring milestones", () => {
    const lines = Array.from(
      { length: 22 },
      (_, index) => `Working through part ${index} of the change.`,
    );
    lines.splice(5, 0, "Server side done; now the web side.");
    lines.splice(12, 0, "Tests pass for the reducer.");
    lines.push("Opening the PR with screenshots.");
    const picked = selectProgressCheckpoints(lines);
    expect(picked.length).toBeLessThanOrEqual(MAX_PROGRESS_CHECKPOINTS);
    expect(picked).toContain("Server side done; now the web side");
    expect(picked).toContain("Tests pass for the reducer");
    // The newest line is what the agent is doing now.
    expect(picked.at(-1)).toBe("Opening the PR with screenshots");
    // Still in the order they happened.
    expect(picked.indexOf("Server side done; now the web side")).toBeLessThan(
      picked.indexOf("Tests pass for the reducer"),
    );
  });
});

describe("progressChecklistSteps", () => {
  const lines = ["Tracing where the state lives.", "Writing the server guards now."];

  it("waits for a second progress line", () => {
    expect(progressChecklistSteps(lines.slice(0, 1), false)).toEqual([]);
  });

  it("marks earlier lines done and the newest running", () => {
    expect(progressChecklistSteps(lines, false).map((step) => step.status)).toEqual([
      "completed",
      "running",
    ]);
  });

  it("marks every line done when the run completes", () => {
    expect(progressChecklistSteps(lines, true).map((step) => step.status)).toEqual([
      "completed",
      "completed",
    ]);
  });
});

describe("runProgressLines", () => {
  it("takes the run's messages that came before more work, not its closing reply", () => {
    const entries = [
      say("Another run's line.", OTHER_RUN),
      work(command(), OTHER_RUN),
      say("Tracing where the state lives."),
      work(command()),
      work(command()),
      say("Writing the server guards now."),
      work(command()),
      say("All done: the guard is in."),
    ];
    expect(runProgressLines(entries, RUN)).toEqual([
      "Tracing where the state lives.",
      "Writing the server guards now.",
    ]);
  });
});

describe("deriveRunChecklist", () => {
  const progress = [
    say("Tracing where the state lives."),
    work(command()),
    say("Writing the server guards now."),
    work(command()),
  ];

  it("builds the fallback from progress lines once there are two", () => {
    const checklist = deriveRunChecklist(progress, RUN, false);
    expect(checklist.fallbackSteps.map((step) => step.text)).toEqual([
      "Tracing where the state lives",
      "Writing the server guards now",
    ]);
    expect(deriveRunChecklist(progress.slice(0, 2), RUN, false).fallbackSteps).toEqual([]);
  });

  it("lets the agent's own task list win over the fallback", () => {
    const entries = [
      ...progress,
      work(todo([{ id: "1", text: "Fix the guard", status: "running" }])),
    ];
    const checklist = deriveRunChecklist(entries, RUN, false);
    expect(checklist.fallbackSteps).toEqual([]);
    expect(checklist.items.some((projected) => projected.item.type === "todo_list")).toBe(true);
  });

  it("completes the fallback when the run ends", () => {
    expect(
      deriveRunChecklist(progress, RUN, true).fallbackSteps.every(
        (step) => step.status === "completed",
      ),
    ).toBe(true);
  });

  it("hands back the same checklist while nothing changed", () => {
    const first = deriveRunChecklist(progress, RUN, false);
    expect(deriveRunChecklist([...progress], RUN, false)).toBe(first);
    expect(deriveRunChecklist(progress, RUN, true)).not.toBe(first);
  });
});
