import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { Spinner } from "../ui/spinner";
import {
  type TaskChecklistStepState as StepState,
  taskChecklistStates,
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
export function useCardCollapsed(
  kind: "live-activity" | "live-checks",
  collapsedByDefault: boolean,
) {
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
    <ol className="grid grid-cols-1 gap-0.5">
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
