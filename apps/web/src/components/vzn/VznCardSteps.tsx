import { useGT } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  LoaderCircleIcon,
  MessageCircleIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import type { ChecksState, CheckCounts, StepStatus } from "./liveCardState";

const ICON = {
  todo: CircleIcon,
  now: LoaderCircleIcon,
  done: CircleCheckIcon,
  warn: CircleAlertIcon,
  bad: CircleXIcon,
  said: MessageCircleIcon,
} as const;

const ICON_TONE: Record<StepStatus, string> = {
  todo: "text-muted-foreground/70",
  now: "text-info",
  done: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
  said: "text-muted-foreground",
};

const BAR_TONE: Record<StepStatus, string> = {
  todo: "border-border",
  now: "border-info",
  done: "border-success",
  warn: "border-warning",
  bad: "border-destructive",
  said: "border-muted-foreground/50",
};

const TEXT_TONE: Partial<Record<StepStatus, string>> = {
  warn: "text-warning-foreground",
  bad: "text-destructive-foreground",
};

export interface CardStep {
  readonly id: string;
  readonly label: string;
  readonly status: StepStatus;
  /** Spins the icon, for work that is running right now. */
  readonly running?: boolean;
  readonly detail: string;
  /** The state in words for a screen reader, when the detail doesn't say it. */
  readonly spoken?: string | undefined;
  readonly notes?: ReadonlyArray<string>;
  readonly counts?: CheckCounts | null;
  readonly current?: boolean;
}

/** The steps side by side, or one per line when the card is narrow. */
export function CardSteps(props: {
  readonly steps: ReadonlyArray<CardStep>;
  readonly muted?: boolean;
}) {
  return (
    <ol
      className={cn(
        "mt-3 grid gap-x-3 @[25rem]:auto-cols-fr @[25rem]:grid-flow-col",
        props.muted && "opacity-75",
      )}
    >
      {props.steps.map((step) => {
        const Icon =
          step.running === false && step.status === "now" ? CircleIcon : ICON[step.status];
        return (
          <li
            key={step.id}
            data-step={step.id}
            data-step-status={step.status}
            aria-current={step.current ? "step" : undefined}
            className={cn(
              "grid min-w-0 grid-cols-[5.25rem_minmax(0,1fr)] content-start items-start gap-x-1 border-s-2 py-1 ps-2 text-xs",
              "@[25rem]:grid-cols-1 @[25rem]:gap-y-0.5 @[25rem]:border-s-0 @[25rem]:border-t-2 @[25rem]:ps-0 @[25rem]:pt-1.5 @[25rem]:pb-0",
              BAR_TONE[step.status],
            )}
          >
            <span
              className={cn(
                "flex items-center gap-1.5 font-medium",
                step.status === "todo" && "text-muted-foreground",
              )}
            >
              <Icon
                className={cn(
                  "size-3.5 shrink-0",
                  ICON_TONE[step.status],
                  Icon === LoaderCircleIcon && "animate-spin motion-reduce:animate-none",
                )}
                aria-hidden
              />
              {step.label}
            </span>
            <span className="min-w-0">
              {step.counts ? <CheckBar counts={step.counts} /> : null}
              <span
                className={cn("block break-words text-muted-foreground", TEXT_TONE[step.status])}
              >
                {step.spoken === undefined ? null : (
                  <span className="sr-only">{step.spoken}: </span>
                )}
                {step.detail}
              </span>
              {step.notes?.map((note) => (
                <span key={note} className="block break-words text-muted-foreground">
                  {note}
                </span>
              ))}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const MAX_SEGMENTS = 20;

/** One segment per check, or one continuous bar when there are many. The text beside it says it. */
function CheckBar({ counts }: { readonly counts: CheckCounts }) {
  const parts = [
    { key: "passed", count: counts.passed, className: "bg-success" },
    { key: "failed", count: counts.failed, className: "bg-destructive" },
    { key: "running", count: counts.running, className: "bg-info/45" },
  ];
  const many = counts.total > MAX_SEGMENTS;
  return (
    <span
      className={cn(
        "my-1.5 flex h-1 overflow-hidden rounded-full",
        !many && "gap-0.5 rounded-none",
      )}
      data-check-bar={many ? "continuous" : "segments"}
      aria-hidden
    >
      {many
        ? parts
            .filter((part) => part.count > 0)
            .map((part) => (
              <span key={part.key} className={part.className} style={{ flexGrow: part.count }} />
            ))
        : parts.flatMap((part) =>
            Array.from({ length: part.count }, (_, index) => (
              <span
                key={`${part.key}${index}`}
                className={cn("min-w-0 flex-1 rounded-full", part.className)}
              />
            )),
          )}
    </span>
  );
}

export function checksCounts(checks: ChecksState): CheckCounts | null {
  return checks.kind === "unknown" ? null : checks.counts;
}

/** The words for a checks state; counts only when they are known for this commit. */
export function useChecksText() {
  const gt = useGT();
  return (checks: ChecksState): string => {
    switch (checks.kind) {
      case "unknown":
        return gt("None reported yet", { $context: "no checks on a pull request" });
      case "failing":
        return checks.failedName === null
          ? gt("A check failed")
          : gt("{name} failed", { name: checks.failedName });
      case "passing":
      case "running":
        if (checks.counts !== null) {
          return gt("{passed} of {total} passed", {
            passed: checks.counts.passed,
            total: checks.counts.total,
          });
        }
        return checks.kind === "passing"
          ? gt("Passing", { $context: "pull request checks" })
          : gt("Running", { $context: "pull request checks" });
    }
  };
}

/** The gray row at the card's foot: what happens next, and its buttons. */
export function CardNext(props: { readonly text: string; readonly children?: ReactNode }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2">
      <p className="min-w-0 flex-1 basis-40 break-words text-xs">{props.text}</p>
      {props.children ? <div className="flex flex-wrap gap-1.5">{props.children}</div> : null}
    </div>
  );
}
