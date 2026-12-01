import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { Spinner } from "../ui/spinner";
import {
  type TaskChecklistStepState as StepState,
  taskChecklistStates,
  taskProgressSummary,
} from "./TaskProgressCard.logic";

/** "12 steps": how much work a folded turn holds. */
export function StepCountLabel({ count }: { readonly count: number }) {
  const gt = useGT();
  return <>{gt("{count, plural, one {# step} other {# steps}}", { count })}</>;
}

function StepIcon({ state, active }: { readonly state: StepState; readonly active: boolean }) {
  if (state === "done") {
    return (
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center rounded-full bg-muted-foreground/70"
      >
        <CheckIcon className="size-2.5 text-background" strokeWidth={3.5} />
      </span>
    );
  }
  if (state === "current" && active) {
    return <Spinner size="sm" tone="muted" className="size-4 shrink-0" />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "size-4 shrink-0 rounded-full border-2",
        state === "current" ? "border-foreground/70" : "border-muted-foreground/45",
      )}
    />
  );
}

/**
 * Whether a kind of card shows only its one-line summary. The choice holds for every card of that
 * kind and survives reloads.
 */
export function useCardCollapsed(kind: "checklist" | "live-activity", collapsedByDefault: boolean) {
  return useLocalStorage(`vzn:card-collapsed:${kind}`, collapsedByDefault, Schema.Boolean);
}

/** Every step of a checklist, one row each. */
export function ChecklistSteps({
  steps,
  active,
}: {
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
  readonly active: boolean;
}) {
  const states = taskChecklistStates(steps, active);
  return (
    <ol className="grid gap-0.5">
      {steps.map((step, index) => {
        const state = states[index] ?? "pending";
        return (
          <li
            key={step.id}
            className={cn(
              "flex min-w-0 items-start gap-2.5 rounded-lg px-2 py-1 text-sm leading-snug",
              state === "current" && "bg-accent/70",
            )}
            aria-current={state === "current" ? "step" : undefined}
            data-step-state={state}
          >
            <span className="flex h-5 items-center">
              <StepIcon state={state} active={active} />
            </span>
            <span
              className={cn(
                "min-w-0 break-words",
                state === "done" &&
                  "text-muted-foreground line-through decoration-muted-foreground/50",
                state === "current" && "font-medium text-foreground",
                state === "pending" && "text-foreground/90",
              )}
            >
              {step.text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The agent's checklist for a run: one card in the message flow, updated in place as it works
 * and kept in the transcript afterwards as the record of its steps. It folds to one row.
 */
export function TaskProgressCard({
  steps,
  active,
}: {
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
  readonly active: boolean;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useCardCollapsed("checklist", false);
  const { done, total, current } = taskProgressSummary(steps);
  const finished = done === total;
  return (
    <section
      aria-label={gt("Task progress")}
      className="rounded-xl border border-border/70 bg-card/40 p-1.5"
      data-task-progress-card
      data-collapsed={collapsed ? "" : undefined}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left text-muted-foreground text-xs hover:bg-accent/50"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
        data-card-toggle
      >
        {collapsed ? (
          <span className="flex h-5 items-center">
            <StepIcon state={finished ? "done" : "current"} active={active && !finished} />
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            collapsed && !finished && "text-foreground text-sm",
          )}
        >
          {collapsed && current && !finished
            ? current.text
            : collapsed
              ? gt("All steps done")
              : gt("Steps")}
        </span>
        <span className="shrink-0 tabular-nums">{gt("{done} of {total}", { done, total })}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", collapsed && "-rotate-90")}
        />
      </button>
      {collapsed ? null : <ChecklistSteps steps={steps} active={active} />}
    </section>
  );
}
