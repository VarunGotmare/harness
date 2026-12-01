import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScheduledTask } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, RepeatIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AgentFace } from "./AgentFace";
import {
  agentForThread,
  taskRouteParams,
  taskState,
  taskTitle,
  type TaskState,
  type VznAgent,
} from "./agents";
import {
  addDays,
  dayKey,
  DENSE_INTERVAL_MS,
  monthGridStart,
  routineAgent,
  routineName,
  routineRunsBetween,
  startOfDay,
  weekStart,
} from "./routines";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useRoutines } from "./useRoutines";
import { RoutineDialog, type RoutineSeed } from "./VznRoutinesPage";
import { TaskViewSwitch, VznPage } from "./VznParts";

const WEEK_STARTS_ON = 1;
const MONTH_CELL_ITEMS = 3;

type CalendarItem =
  | {
      readonly kind: "routine";
      readonly key: string;
      readonly at: Date;
      readonly task: ScheduledTask;
      readonly agent: VznAgent | undefined;
      /** Set for a routine that runs more often than hourly, shown once a day. */
      readonly everyMinutes?: number;
    }
  | {
      readonly kind: "task";
      readonly key: string;
      readonly at: Date;
      readonly thread: EnvironmentThreadShell;
      readonly agent: VznAgent | undefined;
      readonly state: TaskState;
    };

const STATE_TONE: Record<TaskState, string> = {
  running: "#f5c84c",
  queued: "#9a9aa0",
  "needs-you": "#f0a33a",
  failed: "#f2667f",
  review: "#a78bfa",
  finished: "#3ecf8e",
};

/** Tasks on the day they started, and routine runs on the days they will run. */
function calendarItems(
  from: Date,
  to: Date,
  now: Date,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  routines: ReadonlyArray<ScheduledTask>,
  agents: ReadonlyArray<VznAgent>,
): Map<string, CalendarItem[]> {
  const days = new Map<string, CalendarItem[]>();
  const push = (item: CalendarItem) => {
    const key = dayKey(item.at);
    const list = days.get(key) ?? [];
    list.push(item);
    days.set(key, list);
  };
  for (const thread of threads) {
    const at = new Date(thread.createdAt);
    if (at < from || at >= to) continue;
    push({
      kind: "task",
      key: `task:${thread.environmentId}:${thread.id}`,
      at,
      thread,
      agent: agentForThread(thread, agents),
      state: taskState(thread),
    });
  }
  for (const task of routines) {
    const agent = routineAgent(task, agents);
    const dense = task.schedule.type === "interval" && task.schedule.everyMs < DENSE_INTERVAL_MS;
    if (dense && task.schedule.type === "interval") {
      const seen = new Set<string>();
      for (const at of routineRunsBetween(task, from, to, now, 5000)) {
        const key = dayKey(at);
        if (seen.has(key)) continue;
        seen.add(key);
        push({
          kind: "routine",
          key: `routine:${task.id}:${key}`,
          at,
          task,
          agent,
          everyMinutes: Math.round(task.schedule.everyMs / 60_000),
        });
      }
      continue;
    }
    for (const at of routineRunsBetween(task, from, to, now)) {
      push({ kind: "routine", key: `routine:${task.id}:${at.getTime()}`, at, task, agent });
    }
  }
  for (const list of days.values()) list.sort((a, b) => a.at.getTime() - b.at.getTime());
  return days;
}

export function VznCalendarPage() {
  const gt = useGT();
  const locale = useLocale();
  const nowMinute = useNowMinute();
  const now = new Date(nowMinute);
  const workspace = useAgentWorkspace();
  const { agents, threads } = workspace;
  const routines = useRoutines();
  const projects = workspace.projects.filter(
    (project) => project.environmentId === routines.environmentId,
  );
  const [mode, setMode] = useState<"month" | "week">("month");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const [seed, setSeed] = useState<RoutineSeed | null>(null);
  const navigate = useNavigate();

  const from =
    mode === "month" ? monthGridStart(anchor, WEEK_STARTS_ON) : weekStart(anchor, WEEK_STARTS_ON);
  const dayCount = mode === "month" ? 42 : 7;
  const to = addDays(from, dayCount);
  const days = Array.from({ length: dayCount }, (_, index) => addDays(from, index));
  const items = calendarItems(from, to, now, threads, routines.routines, agents);
  const selectedDay = days.find((day) => dayKey(day) === selected) ?? days[0]!;
  const selectedItems = items.get(dayKey(selectedDay)) ?? [];

  const move = (direction: -1 | 1) => {
    const next = new Date(anchor);
    if (mode === "month") next.setMonth(anchor.getMonth() + direction, 1);
    else next.setDate(anchor.getDate() + direction * 7);
    setAnchor(next);
  };
  const title =
    mode === "month"
      ? new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(anchor)
      : `${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(from)} – ${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" }).format(addDays(to, -1))}`;
  const weekdayLabels = days
    .slice(0, 7)
    .map((day) => new Intl.DateTimeFormat(locale, { weekday: "short" }).format(day));
  const todayKey = dayKey(now);

  const openItem = (item: CalendarItem) => {
    if (item.kind === "routine") setSeed({ kind: "edit", task: item.task });
    else
      void navigate({
        to: "/task/$taskEnvironmentId/$taskId",
        params: taskRouteParams(item.thread),
      });
  };

  return (
    <VznPage
      title={gt("Calendar")}
      fullWidth
      actions={
        <div className="flex items-center gap-2">
          <TaskViewSwitch current="calendar" />
          <Button
            size="sm"
            disabled={agents.length === 0 || projects.length === 0}
            onClick={() => setSeed({ kind: "new" })}
          >
            <PlusIcon />
            <T>New routine</T>
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-44 font-medium text-lg">{title}</h2>
        <Button size="icon-sm" variant="ghost" aria-label={gt("Previous")} onClick={() => move(-1)}>
          <ChevronLeftIcon />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setAnchor(startOfDay(new Date()));
            setSelected(dayKey(new Date()));
          }}
        >
          <T>Today</T>
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={gt("Next")} onClick={() => move(1)}>
          <ChevronRightIcon />
        </Button>
        <div className="ml-auto flex items-center gap-3">
          <Legend />
          <ToggleGroup
            aria-label={gt("Calendar range")}
            variant="segmented"
            value={[mode]}
            onValueChange={(next) => {
              if (next[0] === "month" || next[0] === "week") setMode(next[0]);
            }}
          >
            <Toggle value="month">{gt("Month")}</Toggle>
            <Toggle value="week">{gt("Week")}</Toggle>
          </ToggleGroup>
        </div>
      </div>

      <div className="grid gap-4 2xl:grid-cols-[1fr_18rem]">
        <div className="overflow-hidden rounded-xl border">
          <div className="grid grid-cols-7 border-b bg-muted/40">
            {weekdayLabels.map((label) => (
              <div key={label} className="px-2 py-1.5 text-muted-foreground text-xs">
                {label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day, index) => {
              const key = dayKey(day);
              const list = items.get(key) ?? [];
              const outside = mode === "month" && day.getMonth() !== anchor.getMonth();
              const shown = mode === "month" ? list.slice(0, MONTH_CELL_ITEMS) : list;
              return (
                <div
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-pressed={key === selected}
                  onClick={() => setSelected(key)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") setSelected(key);
                  }}
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 border-b p-1.5 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40",
                    index % 7 !== 6 && "border-r",
                    mode === "month" ? "min-h-28" : "min-h-[28rem]",
                    outside && "bg-muted/20 text-muted-foreground",
                    key === selected && "bg-accent/50",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-6 place-items-center rounded-full text-xs tabular-nums",
                      key === todayKey && "bg-primary font-medium text-primary-foreground",
                    )}
                  >
                    {day.getDate()}
                  </span>
                  {shown.map((item) => (
                    <CalendarChip
                      key={item.key}
                      item={item}
                      locale={locale}
                      compact={mode === "month"}
                      onOpen={() => openItem(item)}
                    />
                  ))}
                  {list.length > shown.length ? (
                    <span className="px-1 text-2xs text-muted-foreground">
                      {gt("+{count} more", { count: list.length - shown.length })}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <aside className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h3 className="font-medium text-sm">
            {new Intl.DateTimeFormat(locale, {
              weekday: "long",
              month: "long",
              day: "numeric",
            }).format(selectedDay)}
          </h3>
          {selectedItems.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              <T>Nothing on this day.</T>
            </p>
          ) : (
            <ol className="flex flex-col gap-2">
              {selectedItems.map((item) => (
                <li key={item.key}>
                  <AgendaRow item={item} locale={locale} onOpen={() => openItem(item)} />
                </li>
              ))}
            </ol>
          )}
          {selectedDay >= startOfDay(now) ? (
            <Button
              size="sm"
              variant="outline"
              className="mt-auto"
              disabled={agents.length === 0 || projects.length === 0}
              onClick={() => {
                const at = new Date(selectedDay);
                at.setHours(9, 0, 0, 0);
                if (at <= now) at.setTime(now.getTime() + 3_600_000);
                setSeed({ kind: "new", schedule: { type: "once", runAt: at.toISOString() } });
              }}
            >
              <PlusIcon />
              <T>Schedule on this day</T>
            </Button>
          ) : null}
        </aside>
      </div>

      {seed ? (
        <RoutineDialog
          seed={seed}
          agents={agents}
          projects={projects}
          onSave={routines.save}
          onClose={() => setSeed(null)}
        />
      ) : null}
    </VznPage>
  );
}

function Legend() {
  return (
    <span className="hidden items-center gap-3 text-muted-foreground text-xs xl:inline-flex">
      <span className="inline-flex items-center gap-1">
        <RepeatIcon className="size-3" />
        <T>Routine</T>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="size-2 rounded-full" style={{ backgroundColor: STATE_TONE.finished }} />
        <T>Task</T>
      </span>
    </span>
  );
}

function itemLabel(item: CalendarItem) {
  return item.kind === "routine" ? routineName(item.task) : taskTitle(item.thread);
}

function CalendarChip({
  item,
  locale,
  compact,
  onOpen,
}: {
  readonly item: CalendarItem;
  readonly locale: string;
  /** Month cells are narrow, so the title gets the room and the time moves to the label. */
  readonly compact: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const color = item.kind === "routine" ? (item.agent?.hex ?? "#6aa6ff") : STATE_TONE[item.state];
  const time =
    item.kind === "routine" && item.everyMinutes !== undefined
      ? item.everyMinutes % 60 === 0
        ? gt("every {hours}h", { hours: item.everyMinutes / 60 })
        : gt("every {minutes}m", { minutes: item.everyMinutes })
      : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(item.at);
  return (
    <button
      type="button"
      aria-label={`${time} ${itemLabel(item)}`}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        "flex w-full min-w-0 cursor-pointer gap-1 rounded-md px-1.5 py-0.5 text-left text-2xs leading-4 transition-colors hover:brightness-125",
        compact ? "items-center" : "flex-col items-start",
        item.kind === "routine" ? "border border-dashed" : "border border-transparent",
      )}
      style={{
        backgroundColor: `${color}1f`,
        borderColor: item.kind === "routine" ? `${color}80` : undefined,
      }}
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-1">
        {item.kind === "routine" ? (
          <RepeatIcon className="size-2.5 shrink-0" style={{ color }} />
        ) : (
          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        )}
        {compact ? null : (
          <span className="shrink-0 text-muted-foreground tabular-nums">{time}</span>
        )}
        {compact ? <span className="truncate">{itemLabel(item)}</span> : null}
      </span>
      {compact ? null : <span className="line-clamp-2 w-full">{itemLabel(item)}</span>}
    </button>
  );
}

function AgendaRow({
  item,
  locale,
  onOpen,
}: {
  readonly item: CalendarItem;
  readonly locale: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const stateLabel: Record<TaskState, string> = {
    running: gt("Running"),
    queued: gt("Queued"),
    "needs-you": gt("Needs you"),
    failed: gt("Failed"),
    review: gt("In review"),
    finished: gt("Finished"),
  };
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors hover:bg-accent"
    >
      {item.agent ? (
        <AgentFace agent={item.agent} size={22} />
      ) : (
        <RepeatIcon className="mt-0.5 size-4 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{itemLabel(item)}</span>
        <span className="block text-muted-foreground text-xs">
          {item.kind === "routine" && item.everyMinutes !== undefined
            ? item.everyMinutes % 60 === 0
              ? gt("Every {hours} h", { hours: item.everyMinutes / 60 })
              : gt("Every {minutes} min", { minutes: item.everyMinutes })
            : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(
                item.at,
              )}
          {" · "}
          {item.kind === "routine" ? gt("Routine") : stateLabel[item.state]}
        </span>
      </span>
    </button>
  );
}
