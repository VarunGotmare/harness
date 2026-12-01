import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScheduledTask } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale, Var } from "gt-react";
import { CalendarClockIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";

import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import {
  agentForThread,
  agentState,
  taskNumber,
  taskRouteParams,
  taskTitle,
  type VznAgent,
} from "./agents";
import { taskState, threadLane, type TaskState, type ThreadLane } from "./lanes";
import { addDays, routineAgent, routineName, routineRunsBetween, whenLabel } from "./routines";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useRoutines } from "./useRoutines";
import { BackgroundHintLabel, NewTaskDialog, TaskViewSwitch, VznPage } from "./VznParts";

const FINISHED_SHOWN = 20;

type Column = "scheduled" | ThreadLane;

const COLUMN_TONE: Record<Column, string> = {
  scheduled: "#6aa6ff",
  working: "#f5c84c",
  waiting: "#f0a33a",
  review: "#a78bfa",
  finished: "#3ecf8e",
};

const STATE_TONE: Record<TaskState, string> = {
  queued: COLUMN_TONE.working,
  running: COLUMN_TONE.working,
  "needs-you": COLUMN_TONE.waiting,
  failed: "#f2667f",
  review: COLUMN_TONE.review,
  finished: COLUMN_TONE.finished,
};

/** Every agent task as a card, in a lane for where it stands, with the next routine runs first. */
export function VznBoardPage() {
  const gt = useGT();
  const { agents, byAgent, threads, projects, startTask } = useAgentWorkspace();
  const { routines } = useRoutines();
  const [creating, setCreating] = useState(false);
  const busy = new Set(
    agents
      .filter((agent) => agentState(byAgent.get(agent.name) ?? []) === "working")
      .map((agent) => agent.name),
  );
  const now = new Date(useNowMinute());
  const upcoming = routines
    .flatMap((task) =>
      routineRunsBetween(task, now, addDays(now, 7), now, 1).map((at) => ({ task, at })),
    )
    .toSorted((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, 12);
  const open = threads.filter((thread) => thread.archivedAt === null);
  const inLane = (lane: ThreadLane) => open.filter((thread) => threadLane(thread) === lane);
  const card = (thread: EnvironmentThreadShell) => (
    <TaskCard
      key={`${thread.environmentId}:${thread.id}`}
      thread={thread}
      threads={threads}
      agents={agents}
      state={taskState(thread)}
    />
  );
  const laneLabel: Record<ThreadLane, string> = {
    working: gt("Working"),
    waiting: gt("Waiting for you"),
    review: gt("In review"),
    finished: gt("Finished"),
  };
  const finished = inLane("finished").toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const activeLanes = (["working", "waiting", "review"] as const).map((lane) => {
    const list = inLane(lane).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return {
      id: lane,
      label: laneLabel[lane],
      count: list.length,
      body:
        list.length === 0 ? (
          <EmptyColumn>
            <T>Nothing here</T>
          </EmptyColumn>
        ) : (
          list.map(card)
        ),
    };
  });

  const columns: ReadonlyArray<{ id: Column; label: string; count: number; body: ReactNode }> = [
    {
      id: "scheduled",
      label: gt("Scheduled"),
      count: upcoming.length,
      body:
        upcoming.length === 0 ? (
          <EmptyColumn>
            <T>
              No routines in the next week.{" "}
              <Link to="/routines" className="underline">
                Add one
              </Link>
            </T>
          </EmptyColumn>
        ) : (
          upcoming.map(({ task, at }) => (
            <ScheduledCard key={`${task.id}:${at.getTime()}`} task={task} at={at} agents={agents} />
          ))
        ),
    },
    ...activeLanes,
    {
      id: "finished",
      label: laneLabel.finished,
      count: finished.length,
      body: (
        <>
          {finished.slice(0, FINISHED_SHOWN).map(card)}
          {finished.length > FINISHED_SHOWN ? (
            <Link to="/tasks" className="px-1 text-muted-foreground text-xs hover:underline">
              {gt("{count} more in the list", { count: finished.length - FINISHED_SHOWN })}
            </Link>
          ) : null}
          {finished.length === 0 ? (
            <EmptyColumn>
              <T>Nothing here</T>
            </EmptyColumn>
          ) : null}
        </>
      ),
    },
  ];

  return (
    <VznPage
      title={gt("Board")}
      subtitle={
        <T>
          <Var>{open.length - finished.length}</Var> open tasks · <Var>{upcoming.length}</Var>{" "}
          routines due this week
        </T>
      }
      actions={
        <div className="flex items-center gap-2">
          <TaskViewSwitch current="board" />
          <Button size="sm" disabled={agents.length === 0} onClick={() => setCreating(true)}>
            <PlusIcon />
            <T>New task</T>
          </Button>
        </div>
      }
      fullWidth
    >
      <div className="-mx-1 flex min-h-[60vh] gap-3 overflow-x-auto px-1 pb-2">
        {columns.map((column) => (
          <section
            key={column.id}
            aria-label={column.label}
            className="flex min-w-40 flex-1 flex-col gap-2 rounded-xl bg-muted/40 p-2"
          >
            <header className="flex items-center gap-2 px-1 py-0.5 text-xs">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ backgroundColor: COLUMN_TONE[column.id] }}
              />
              <span className="font-medium">{column.label}</span>
              <span className="text-muted-foreground tabular-nums">{column.count}</span>
            </header>
            <div className="flex flex-col gap-2">{column.body}</div>
          </section>
        ))}
      </div>
      {creating ? (
        <NewTaskDialog
          open
          onOpenChange={setCreating}
          agents={agents}
          busy={busy}
          projects={projects}
          onStart={startTask}
        />
      ) : null}
    </VznPage>
  );
}

function EmptyColumn({ children }: { readonly children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed px-3 py-4 text-center text-muted-foreground text-xs">
      {children}
    </p>
  );
}

function TaskCard({
  thread,
  threads,
  agents,
  state,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly state: TaskState;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { timestampFormat } = usePrimarySettings();
  const agent = agentForThread(thread, agents);
  return (
    <button
      type="button"
      onClick={() =>
        void navigate({ to: "/task/$taskEnvironmentId/$taskId", params: taskRouteParams(thread) })
      }
      className="flex cursor-pointer flex-col gap-2 rounded-lg border bg-card p-3 text-left shadow-xs transition-colors hover:border-foreground/20"
      style={{ borderLeft: `2px solid ${STATE_TONE[state]}` }}
    >
      <span className="font-mono text-3xs text-muted-foreground">
        {gt("TASK-{number}", { number: taskNumber(thread, threads) })}
      </span>
      <span className="line-clamp-2 text-sm leading-snug">{taskTitle(thread)}</span>
      <BackgroundHintLabel thread={thread} />
      <span className="flex items-center justify-between gap-2 text-muted-foreground text-xs">
        {agent ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <AgentFace
              agent={agent}
              size={16}
              state={state === "running" ? "working" : state === "needs-you" ? "needs-you" : "idle"}
            />
            <span className="truncate">{agent.label}</span>
          </span>
        ) : (
          <span />
        )}
        <span className="shrink-0">{formatShortTimestamp(thread.createdAt, timestampFormat)}</span>
      </span>
    </button>
  );
}

function ScheduledCard({
  task,
  at,
  agents,
}: {
  readonly task: ScheduledTask;
  readonly at: Date;
  readonly agents: ReadonlyArray<VznAgent>;
}) {
  const locale = useLocale();
  const now = new Date(useNowMinute());
  const agent = routineAgent(task, agents);
  return (
    <Link
      to="/routines"
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-dashed bg-card/60 p-3 text-left transition-colors hover:border-foreground/20",
      )}
    >
      <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
        <CalendarClockIcon className="size-3" />
        {whenLabel(at, now, locale)}
      </span>
      <span className="line-clamp-2 text-sm leading-snug">{routineName(task)}</span>
      {agent ? (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
          <AgentFace agent={agent} size={16} />
          {agent.label}
        </span>
      ) : null}
    </Link>
  );
}
