import type {
  EnvironmentId,
  OrchestrationV2PlanStep,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@t3tools/client-runtime/work-log/item-detail";
import { useGT } from "gt-react";
import { ChevronDownIcon, CircleCheckIcon, CircleXIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "../../lib/utils";
import { tickTextContent } from "../../lib/tickTextContent";
import { useTurnItemDetail } from "../../state/queries";
import { ChecklistSteps, useCardCollapsed } from "../chat/TaskProgressCard";
import { formatWorkingTimerNow } from "../chat/TimelineWorkGroupRows.logic";
import { TimelineRowCtx, type TurnItemSource } from "../chat/timelineRowContext";
import { Spinner } from "../ui/spinner";
import type { ActionStatus } from "./actionCards";
import { commandPhraseText } from "./liveStatus";
import {
  deriveLiveActivity,
  summarizeTestRuns,
  testRunCard,
  testRunCounts,
  testRunName,
  testRunTitle,
  type TestRunCard,
} from "./testRuns";

interface DetailScope {
  readonly environmentId: EnvironmentId;
  readonly source: TurnItemSource | undefined;
}

/** A test run's card, from its full output once it settles: the wire may leave the counts out. */
function useTestRunCard(
  projected: OrchestrationV2ProjectedTurnItem,
  scope: DetailScope,
): TestRunCard | null {
  const wireItem = projected.item;
  const wireCard = testRunCard(wireItem);
  const settled = wireCard !== null && wireCard.status !== "running";
  const detail = useTurnItemDetail(
    settled && turnItemNeedsDetailFetch(wireItem)
      ? {
          environmentId: scope.environmentId,
          threadId: projected.sourceThreadId,
          itemId: projected.sourceItemId,
          revision: turnItemDetailRevision(wireItem),
        }
      : null,
    scope.source?.detail,
  );
  const fetched = detail.data?.item;
  return fetched?.type === wireItem.type ? (testRunCard(fetched) ?? wireCard) : wireCard;
}

function StatusIcon({ status }: { readonly status: ActionStatus }) {
  if (status === "running") return <Spinner size="sm" tone="muted" className="size-4 shrink-0" />;
  if (status === "failed") {
    return <CircleXIcon aria-hidden className="size-4 shrink-0 text-destructive" />;
  }
  return <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-success" />;
}

function Counts({ card }: { readonly card: TestRunCard }) {
  const gt = useGT();
  if (card.passed === null && card.failed === null) return null;
  return (
    <span className="shrink-0 text-xs tabular-nums">
      <span className="text-success">{gt("{passed} passed", { passed: card.passed ?? 0 })}</span>
      {card.failed ? (
        <>
          <span className="text-muted-foreground"> · </span>
          <span className="text-destructive">{gt("{failed} failed", { failed: card.failed })}</span>
        </>
      ) : null}
    </span>
  );
}

/** One test run in an opened list: where it ran, how it went. */
function TestRunLine({
  projected,
  scope,
}: {
  readonly projected: OrchestrationV2ProjectedTurnItem;
  readonly scope: DetailScope;
}) {
  const gt = useGT();
  const card = useTestRunCard(projected, scope);
  if (card === null) return null;
  return (
    <li className="flex min-w-0 items-center gap-2.5 px-2 py-1 text-sm" data-test-run={card.status}>
      <StatusIcon status={card.status} />
      <span className="min-w-0 flex-1 truncate text-foreground/90">{testRunName(card, gt)}</span>
      <Counts card={card} />
    </li>
  );
}

function TestRunList({
  items,
  scope,
}: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly scope: DetailScope;
}) {
  return (
    <ol className="grid gap-0.5">
      {items.map((projected) => (
        <TestRunLine key={projected.sourceItemId} projected={projected} scope={scope} />
      ))}
    </ol>
  );
}

/**
 * Every test run of a turn as one row: the newest run's result and how many ran. It opens to list
 * each run, so repeated runs never stack up as cards.
 */
export function VznTestRunsRow({
  items,
}: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const scope = { environmentId: ctx.activeThreadEnvironmentId, source: ctx.turnItemSource };
  const [open, setOpen] = useState(false);
  const latest = useTestRunCard(items.at(-1)!, scope);
  const cards = items.map((projected) => testRunCard(projected.item));
  const summary = summarizeTestRuns([
    ...cards.slice(0, -1).filter((card) => card !== null),
    ...(latest === null ? [] : [latest]),
  ]);
  if (summary === null) return null;
  return (
    <section
      aria-label={gt("Test runs")}
      className={cn(
        "rounded-xl border bg-card/40 p-1.5",
        summary.status === "failed" ? "border-destructive/30" : "border-border/70",
      )}
      data-test-runs={summary.status}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-accent/50"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-card-toggle
      >
        <StatusIcon status={summary.status} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate font-medium text-sm",
            summary.status === "failed" && "text-destructive",
          )}
        >
          {testRunTitle(summary.latest, gt)}
        </span>
        <Counts card={summary.latest} />
        {summary.runs > 1 ? (
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {gt("{count, plural, one {# run} other {# runs}}", { count: summary.runs })}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
        />
      </button>
      {open ? <TestRunList items={items} scope={scope} /> : null}
    </section>
  );
}

function ElapsedTime({
  startedAt,
  environmentId,
}: {
  readonly startedAt: string;
  readonly environmentId: EnvironmentId;
}) {
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(startedAt, environmentId), true)}
      className="shrink-0 text-muted-foreground text-xs tabular-nums"
    />
  );
}

/**
 * The turn's activity, pinned above the composer: the checklist step it is on, what its newest
 * command does, how its test runs went and how long it has worked. One slim row, which opens to
 * the whole checklist and every test run. This is the only place a checklist shows. After the
 * turn ends it keeps the final checklist until the next turn starts.
 */
export function VznLiveActivityCard({
  items,
  fallbackSteps,
  finished = false,
  startedAt,
  environmentId,
  source,
}: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  /** Steps from the turn's progress lines, shown only while the agent keeps no task list. */
  readonly fallbackSteps?: ReadonlyArray<OrchestrationV2PlanStep> | undefined;
  /** The turn has ended: the card shows its final checklist without a spinner. */
  readonly finished?: boolean;
  readonly startedAt: string | null;
  readonly environmentId: EnvironmentId;
  readonly source?: TurnItemSource | undefined;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useCardCollapsed("live-activity", true);
  const activity = deriveLiveActivity(
    items.map((projected) => ({ id: String(projected.sourceItemId), item: projected.item })),
    fallbackSteps,
  );
  if (activity === null) return null;
  // An ended turn keeps its card only for the record of its steps.
  if (finished && activity.steps.length === 0) return null;
  const scope = { environmentId, source };
  const testItems = items.filter((projected) => testRunCard(projected.item) !== null);
  const latestTest = testItems.at(-1);
  const done = activity.steps.filter((step) => step.status === "completed").length;
  const stepLabel = finished
    ? done === activity.steps.length
      ? gt("All {total} steps done", { total: activity.steps.length })
      : gt("{done} of {total} steps done", { done, total: activity.steps.length })
    : activity.step === null
      ? null
      : gt("Step {current}/{total} · {step}", {
          current: activity.step.index + 1,
          total: activity.steps.length,
          step: activity.step.text,
        });
  const commandLabel =
    finished || activity.command === null ? null : commandPhraseText(activity.command.phrase, gt);
  return (
    <section
      aria-label={gt("Live activity")}
      className="mb-2 rounded-xl border border-border/70 bg-card/90 p-1 shadow-xs backdrop-blur"
      data-live-activity={finished ? "finished" : "running"}
      data-checklist-source={
        activity.steps.length === 0 ? undefined : activity.fallback ? "progress" : "tasks"
      }
      data-collapsed={collapsed ? "" : undefined}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-accent/50"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
        data-card-toggle
      >
        {finished ? (
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <Spinner size="sm" tone="muted" className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className={finished ? "text-muted-foreground" : "text-foreground"}>
            {stepLabel ?? commandLabel}
          </span>
          {stepLabel !== null && commandLabel !== null && activity.command?.running ? (
            <span className="text-muted-foreground"> · {commandLabel}</span>
          ) : null}
        </span>
        {latestTest ? <LatestTestCounts projected={latestTest} scope={scope} /> : null}
        {startedAt && !finished ? (
          <ElapsedTime startedAt={startedAt} environmentId={environmentId} />
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            collapsed && "rotate-180",
          )}
        />
      </button>
      {collapsed ? null : (
        <div className="grid gap-1 pt-1">
          {activity.steps.length > 0 ? (
            <ChecklistSteps steps={activity.steps} active={!finished} />
          ) : null}
          {testItems.length > 0 ? <TestRunList items={testItems} scope={scope} /> : null}
        </div>
      )}
    </section>
  );
}

function LatestTestCounts({
  projected,
  scope,
}: {
  readonly projected: OrchestrationV2ProjectedTurnItem;
  readonly scope: DetailScope;
}) {
  const gt = useGT();
  const card = useTestRunCard(projected, scope);
  if (card === null) return null;
  return testRunCounts(card, gt) === null ? null : <Counts card={card} />;
}
