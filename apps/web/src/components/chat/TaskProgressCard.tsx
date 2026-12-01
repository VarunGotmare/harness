import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CircleDashedIcon, CircleDotIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { Spinner } from "../ui/spinner";
import { taskProgressSummary } from "./TaskProgressCard.logic";

/** "12 steps": how much work a folded turn holds. */
export function StepCountLabel({ count }: { readonly count: number }) {
  const gt = useGT();
  return <>{gt("{count, plural, one {# step} other {# steps}}", { count })}</>;
}

function StepIcon({
  status,
  active,
}: {
  readonly status: OrchestrationV2PlanStep["status"];
  readonly active: boolean;
}) {
  if (status === "completed") {
    return <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />;
  }
  if (status === "running") {
    return active ? (
      <Spinner size="sm" tone="muted" className="shrink-0" />
    ) : (
      <CircleDotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    );
  }
  return <CircleDashedIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground/70" />;
}

/**
 * The agent's todo list for a turn, kept in one place and updated as it works,
 * so progress reads at a glance instead of from each rewrite of the list.
 */
export function TaskProgressCard({
  steps,
  active,
}: {
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
  readonly active: boolean;
}) {
  const gt = useGT();
  const { done, total } = taskProgressSummary(steps);
  return (
    <section
      aria-label={gt("Task progress")}
      className="rounded-xl border border-border/60 bg-card/40 px-3 py-2.5"
      data-task-progress-card
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-muted-foreground text-xs">
        <span className="font-medium text-foreground/80">{gt("Progress")}</span>
        <span className="tabular-nums">{gt("{done} of {total}", { done, total })}</span>
      </div>
      <ol className="grid gap-1">
        {steps.map((step) => (
          <li
            key={step.id}
            className="flex min-w-0 items-start gap-2 text-sm leading-snug"
            aria-current={step.status === "running" ? "step" : undefined}
          >
            <span className="flex h-5 items-center">
              <StepIcon status={step.status} active={active} />
            </span>
            <span
              className={cn(
                "min-w-0 break-words",
                step.status === "completed" &&
                  "text-muted-foreground line-through decoration-muted-foreground/40",
                step.status === "pending" && "text-muted-foreground",
                step.status === "running" && "text-foreground",
              )}
            >
              {step.text}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
