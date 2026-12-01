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
