import type {
  EnvironmentId,
  OrchestrationV2PlanStep,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
} from "@t3tools/contracts";
import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@t3tools/client-runtime/work-log/item-detail";
import { useGT } from "gt-react";
import { ChevronDownIcon, CircleCheckIcon, CircleXIcon } from "lucide-react";
import {
  Fragment,
  use,
  useId,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import { useOpenLink } from "../../browser/useOpenLink";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { tickTextContent } from "../../lib/tickTextContent";
import { useTurnItemDetail } from "../../state/queries";
import { ChecklistSteps, useCardCollapsed } from "../chat/TaskProgressCard";
import { formatWorkingTimerNow } from "../chat/TimelineWorkGroupRows.logic";
import { TimelineRowCtx, type TurnItemSource } from "../chat/timelineRowContext";
import { Spinner } from "../ui/spinner";
import type { ActionStatus } from "@t3tools/shared/actionCards";
import { commandPhraseText } from "./liveStatus";
import {
  checksStatus,
  deriveLiveActivity,
  groupTestRunsBySuite,
  summarizeTestRuns,
  testRunCard,
  importantChecks,
  testRunCounts,
  testRunName,
  testRunTargetLabel,
  testRunTitle,
  type CheckRow,
  type ImportantChecks,
  type TestRunCard,
  type TestRunSuite,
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
    <span className="shrink-0 text-xs tabular-nums" data-check-counts>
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
    <ol className="grid grid-cols-1 gap-0.5">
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

// React detaches refs while the element is still in the page, so focus can still be seen here. A
// detach that only swaps the callback leaves the element connected and reports nothing.
const reportFocusLost = (onFocusLost: () => void) => (element: HTMLElement) => () => {
  if (!element.contains(document.activeElement)) return;
  queueMicrotask(() => {
    if (!element.isConnected && document.activeElement === document.body) onFocusLost();
  });
};

/**
 * The turn's activity, pinned above the composer: the only place a checklist shows. It keeps the
 * final checklist until the next turn, or with `unpinWhenDone` only while a step is left.
 */
export function VznLiveActivityCard({
  items,
  fallbackSteps,
  finished = false,
  completed = false,
  unpinWhenDone = false,
  onFocusLost,
  startedAt,
  environmentId,
  source,
  threadRef,
  checksUrl = null,
}: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  /** Steps from the turn's progress lines, shown only while the agent keeps no task list. */
  readonly fallbackSteps?: ReadonlyArray<OrchestrationV2PlanStep> | undefined;
  /** The turn has ended: the card shows its final checklist without a spinner. */
  readonly finished?: boolean;
  /** The turn ended on its own: it did not fail and was not stopped. */
  readonly completed?: boolean;
  /**
   * Take the card away once the turn has ended with every step done. A fallback list marks every
   * step done at any end, so its turn must also have completed.
   */
  readonly unpinWhenDone?: boolean;
  /** The card went away while it held keyboard focus, and nothing else has taken it. */
  readonly onFocusLost?: (() => void) | undefined;
  readonly startedAt: string | null;
  readonly environmentId: EnvironmentId;
  readonly source?: TurnItemSource | undefined;
  /** The thread the card belongs to, so links can open in its in-app browser. */
  readonly threadRef?: ScopedThreadRef | null | undefined;
  /** The thread's checks on GitHub, from `githubChecksUrl`; null leaves check names plain. */
  readonly checksUrl?: string | null | undefined;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useCardCollapsed("live-activity", true);
  const openLink = useOpenLink(threadRef);
  const openChecks: OpenChecks = (url, event) => {
    void openLink(url, { event }).catch((error: unknown) => console.error(error));
  };
  const activity = deriveLiveActivity(
    items.map((projected) => ({ id: String(projected.sourceItemId), item: projected.item })),
    fallbackSteps,
  );
  if (activity === null) return null;
  // An ended turn keeps its card only for the record of its steps.
  if (finished && activity.steps.length === 0) return null;
  const done = activity.steps.filter((step) => step.status === "completed").length;
  const reallyDone = done === activity.steps.length && (completed || !activity.fallback);
  if (finished && unpinWhenDone && reallyDone) return null;
  const scope = { environmentId, source };
  const testItems = items.filter((projected) => testRunCard(projected.item) !== null);
  const latestTest = testItems.at(-1);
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
      ref={onFocusLost ? reportFocusLost(onFocusLost) : undefined}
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
        // `grid-cols-1` lets rows shrink to the card; an implicit column grows to its longest text.
        <div className="grid grid-cols-1 gap-1 pt-1">
          {activity.steps.length > 0 ? (
            <ChecklistSteps steps={activity.steps} active={!finished} />
          ) : null}
          {testItems.length > 0 ? (
            <ChecksSection
              items={testItems}
              scope={scope}
              checksUrl={checksUrl ?? null}
              openChecks={openChecks}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

interface LoadedSuite {
  readonly suite: TestRunSuite<OrchestrationV2ProjectedTurnItem>;
  /** The suite's newest run, from its full output once it settles. */
  readonly card: TestRunCard;
}

type RenderLoadedSuites = (loaded: ReadonlyArray<LoadedSuite>) => ReactNode;

/** Loads each suite's newest result in turn, one hook per suite, then renders them together. */
function LoadedSuites({
  suites,
  index,
  loaded,
  scope,
  render,
}: {
  readonly suites: ReadonlyArray<TestRunSuite<OrchestrationV2ProjectedTurnItem>>;
  /** The next suite to load. */
  readonly index: number;
  readonly loaded: ReadonlyArray<LoadedSuite>;
  readonly scope: DetailScope;
  readonly render: RenderLoadedSuites;
}) {
  const suite = suites[index];
  if (suite === undefined) return render(loaded);
  return (
    <LoadSuite
      key={suite.key}
      suite={suite}
      suites={suites}
      index={index}
      loaded={loaded}
      scope={scope}
      render={render}
    />
  );
}

function LoadSuite({
  suite,
  suites,
  index,
  loaded,
  scope,
  render,
}: {
  readonly suite: TestRunSuite<OrchestrationV2ProjectedTurnItem>;
  readonly suites: ReadonlyArray<TestRunSuite<OrchestrationV2ProjectedTurnItem>>;
  readonly index: number;
  readonly loaded: ReadonlyArray<LoadedSuite>;
  readonly scope: DetailScope;
  readonly render: RenderLoadedSuites;
}) {
  const card = useTestRunCard(suite.runs.at(-1)!, scope);
  return (
    <LoadedSuites
      suites={suites}
      index={index + 1}
      loaded={card === null ? loaded : [...loaded, { suite, card }]}
      scope={scope}
      render={render}
    />
  );
}

/** Opens a check's page the app's usual way: the in-app browser or the system one. */
type OpenChecks = (url: string, event: ReactMouseEvent) => void;

/**
 * The turn's test runs, apart from the steps: one row per area with its newest whole-suite result,
 * narrowed re-runs behind "N more" unless they still fail. It folds on its own and scrolls past a
 * few rows, so runs never push the steps out of view. The header and the rows read the same loaded
 * results, so they never disagree.
 */
function ChecksSection({
  items,
  scope,
  checksUrl,
  openChecks,
}: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly scope: DetailScope;
  readonly checksUrl: string | null;
  readonly openChecks: OpenChecks;
}) {
  const suites = groupTestRunsBySuite(items, (projected) => testRunCard(projected.item));
  const orderOf = new Map(items.map((projected, index) => [projected.sourceItemId, index]));
  return (
    <LoadedSuites
      suites={suites}
      index={0}
      loaded={[]}
      scope={scope}
      render={(loaded) => (
        <ChecksBody
          checks={importantChecks(
            loaded.map(({ suite, card }) => ({
              suite,
              card,
              order: orderOf.get(suite.runs.at(-1)!.sourceItemId) ?? 0,
            })),
          )}
          scope={scope}
          checksUrl={checksUrl}
          openChecks={openChecks}
        />
      )}
    />
  );
}

function ChecksBody({
  checks,
  scope,
  checksUrl,
  openChecks,
}: {
  readonly checks: ImportantChecks<OrchestrationV2ProjectedTurnItem>;
  readonly scope: DetailScope;
  readonly checksUrl: string | null;
  readonly openChecks: OpenChecks;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useCardCollapsed("live-checks", false);
  const [showAll, setShowAll] = useState(false);
  // Hidden rows passed or were settled by a broader pass, so the visible ones say how things stand.
  const latest = checks.visible.map((row) => row.card);
  const status = checksStatus(latest);
  if (status === null) return null;
  const failing = latest.filter(
    (card) => card.status === "failed" || (card.failed ?? 0) > 0,
  ).length;
  const rows = showAll ? [...checks.visible, ...checks.hidden] : checks.visible;
  return (
    <section
      aria-label={gt("Checks")}
      className="mx-1 border-border/60 border-t pt-1"
      data-checks={status}
      data-collapsed={collapsed ? "" : undefined}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-accent/50"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
        data-checks-toggle
      >
        <span className="font-medium text-2xs text-muted-foreground uppercase tracking-wide">
          {gt("Checks")}
        </span>
        <span className="min-w-0 flex-1" />
        {collapsed ? (
          <span
            className={cn(
              "shrink-0 text-xs tabular-nums",
              status === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {status === "running"
              ? gt("Running")
              : failing > 0
                ? gt("{count} failing", { count: failing })
                : gt("All passing")}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            collapsed && "-rotate-90",
          )}
        />
      </button>
      {collapsed ? null : (
        <>
          <ol className="grid max-h-40 grid-cols-1 gap-0.5 overflow-y-auto">
            {rows.map((row) => (
              <CheckSuiteRow
                key={row.suite.key}
                row={row}
                scope={scope}
                checksUrl={checksUrl}
                openChecks={openChecks}
              />
            ))}
          </ol>
          {checks.hidden.length > 0 ? (
            <button
              type="button"
              className="ml-2 rounded px-1 text-2xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
              data-checks-more
            >
              {showAll ? gt("Show fewer") : gt("{count} more", { count: checks.hidden.length })}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * One check: its newest run's result. The name opens the checks on GitHub when the thread has a
 * pull request or a GitHub branch; ×N opens the suite's earlier runs.
 */
function CheckSuiteRow({
  row,
  scope,
  checksUrl,
  openChecks,
}: {
  readonly row: CheckRow<OrchestrationV2ProjectedTurnItem>;
  readonly scope: DetailScope;
  readonly checksUrl: string | null;
  readonly openChecks: OpenChecks;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { card, area } = row;
  const runs = row.suite.runs;
  const target = testRunTargetLabel(card);
  const repeated = runs.length > 1;
  const name = area ? gt("{area} tests", { area }) : gt("Tests");
  return (
    <li
      data-check-suite={card.status}
      data-check-runs={runs.length}
      data-check-narrowed={row.narrowed ? "" : undefined}
    >
      <div className="flex min-w-0 items-start gap-2.5 rounded-lg px-2 py-1 text-sm leading-5">
        <span className="flex h-5 items-center">
          <StatusIcon status={card.status} />
        </span>
        <CheckLabel
          target={target}
          aside={
            <>
              <Counts card={card} />
              {repeated ? (
                <button
                  type="button"
                  className="flex h-5 shrink-0 items-center gap-1 rounded-full px-1 hover:bg-accent/50"
                  aria-expanded={open}
                  aria-label={gt(
                    "{count, plural, one {Show {count} run} other {Show {count} runs}}",
                    {
                      count: runs.length,
                    },
                  )}
                  onClick={() => setOpen(!open)}
                  data-check-history-toggle
                >
                  <span
                    aria-hidden
                    className="rounded-full bg-muted px-1.5 text-2xs text-muted-foreground tabular-nums"
                  >
                    ×{runs.length}
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      "size-3 shrink-0 text-muted-foreground transition-transform",
                      !open && "-rotate-90",
                    )}
                  />
                </button>
              ) : null}
            </>
          }
        >
          {checksUrl === null ? (
            <span data-check-name>{name}</span>
          ) : (
            <a
              href={checksUrl}
              target="_blank"
              rel="noreferrer"
              className="underline-offset-2 hover:underline"
              onClick={(event) => {
                event.preventDefault();
                openChecks(checksUrl, event);
              }}
              data-check-name
            >
              {name}
            </a>
          )}
        </CheckLabel>
      </div>
      {open ? (
        <ol
          className="ml-4 grid grid-cols-1 gap-0.5 border-border/60 border-l pl-1"
          data-check-history
        >
          {runs
            .map((projected, index) => ({ projected, index }))
            .toReversed()
            .map(({ projected, index }) => (
              <CheckRunLine
                key={projected.sourceItemId}
                projected={projected}
                number={index + 1}
                scope={scope}
              />
            ))}
        </ol>
      ) : null}
    </li>
  );
}

/** A long list of files stops here, the rest behind "Show more". */
const MAX_LABEL_LINES = 3;

/**
 * A check's name, then the files it was narrowed to. Lines break between names; a name splits only
 * when it is wider than the row by itself. The result floats at the right of the name's line, or
 * the next one when both don't fit, so other lines use the whole row.
 */
function CheckLabel({
  target,
  aside,
  children,
}: {
  readonly target: string | null;
  /** The counts and run history, at the right of the name when they fit. */
  readonly aside: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const nameId = useId();
  const labelId = useId();
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // The inner text is never clipped, so its height says whether the label needs folding.
  const measure = (text: HTMLDivElement | null) => {
    if (text === null) return;
    return observeResize(text, () => {
      const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
      setLong(text.offsetHeight > lineHeight * MAX_LABEL_LINES + 1);
    });
  };
  return (
    <div className="min-w-0 flex-1 text-foreground/90">
      <div id={labelId} className={cn(!expanded && "max-h-[3lh] overflow-hidden")} data-check-label>
        <div ref={measure} className="flow-root">
          <span id={nameId} className="inline-block max-w-full align-top wrap-anywhere">
            {children}
          </span>
          <div className="float-right ml-2.5 flex h-5 items-center gap-2.5">{aside}</div>
          {target === null ? null : (
            <span className="text-muted-foreground" data-check-target>
              {" · "}
              {[...target.matchAll(/\S+/g)].map(({ 0: name, index }) => (
                // A name can repeat, so its place in the text keys it.
                <Fragment key={index}>
                  {index > 0 ? " " : null}
                  <span className="inline-block max-w-full align-top wrap-anywhere" data-check-file>
                    {name}
                  </span>
                </Fragment>
              ))}
            </span>
          )}
        </div>
      </div>
      {long ? (
        <button
          type="button"
          className="rounded text-2xs text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
          aria-controls={labelId}
          aria-describedby={nameId}
          onClick={() => setExpanded(!expanded)}
          data-check-files-toggle
        >
          {expanded ? gt("Show less") : gt("Show more")}
        </button>
      ) : null}
    </div>
  );
}

/** One earlier run of a suite, newest first: "Run 3" and its counts. */
function CheckRunLine({
  projected,
  number,
  scope,
}: {
  readonly projected: OrchestrationV2ProjectedTurnItem;
  readonly number: number;
  readonly scope: DetailScope;
}) {
  const gt = useGT();
  const card = useTestRunCard(projected, scope);
  if (card === null) return null;
  return (
    <li
      className="flex min-w-0 items-center gap-2 px-2 py-0.5 text-xs"
      data-check-run={card.status}
    >
      <StatusIcon status={card.status} />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {gt("Run {number}", { number })}
      </span>
      <Counts card={card} />
    </li>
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
