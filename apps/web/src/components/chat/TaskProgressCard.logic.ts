import type { OrchestrationV2PlanStep } from "@t3tools/contracts";

/** How far through its todo list the agent is, and the step it is on. */
export function taskProgressSummary(steps: ReadonlyArray<OrchestrationV2PlanStep>): {
  readonly done: number;
  readonly total: number;
  readonly current: OrchestrationV2PlanStep | undefined;
} {
  return {
    done: steps.filter((step) => step.status === "completed").length,
    total: steps.length,
    current:
      steps.find((step) => step.status === "running") ??
      steps.find((step) => step.status === "pending"),
  };
}

export type TaskChecklistStepState = "done" | "current" | "pending";

/**
 * Each step as the checklist draws it: done, the one the agent is on, or still to do. While the
 * run works, the next pending step counts as current; once it ends, only a step left running does.
 */
export function taskChecklistStates(
  steps: ReadonlyArray<OrchestrationV2PlanStep>,
  active = true,
): ReadonlyArray<TaskChecklistStepState> {
  const current = active
    ? taskProgressSummary(steps).current
    : steps.find((step) => step.status === "running");
  return steps.map((step) =>
    step.status === "completed" ? "done" : step === current ? "current" : "pending",
  );
}
