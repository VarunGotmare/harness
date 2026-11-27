import type { ScheduledTask, ScheduledTaskUpsertSchedule } from "@t3tools/contracts";

import type { VznAgent } from "./agents";

/** A routine is a scheduled task whose title starts with "[Agent]", so every run is that agent's task. */
export function routineAgent(
  task: Pick<ScheduledTask, "title">,
  agents: ReadonlyArray<VznAgent>,
): VznAgent | undefined {
  const prefix = /^\s*\[([^\]]+)\]/.exec(task.title)?.[1]?.trim().toLowerCase();
  if (!prefix) return undefined;
  return agents.find(
    (agent) => agent.name === prefix.replace(/\s+/g, "-") || agent.label.toLowerCase() === prefix,
  );
}

export const routineName = (task: Pick<ScheduledTask, "title">) =>
  task.title.replace(/^\s*\[[^\]]+\]\s*/, "");

export const routineTitle = (agent: Pick<VznAgent, "label">, name: string) =>
  `[${agent.label}] ${name.trim()}`;

export type RoutineCadence = "daily" | "weekdays" | "weekly" | "hourly" | "once";

export interface RoutineScheduleDraft {
  readonly cadence: RoutineCadence;
  /** HH:MM, local to the server. */
  readonly time: string;
  /** 0 is Sunday. Used by "weekly". */
  readonly weekdays: ReadonlyArray<number>;
  /** Used by "hourly". */
  readonly everyHours: number;
  /** A `datetime-local` value. Used by "once". */
  readonly runAt: string;
}

const WEEKDAYS = [1, 2, 3, 4, 5];

export function scheduleFromRoutineDraft(
  draft: RoutineScheduleDraft,
): ScheduledTaskUpsertSchedule | null {
  switch (draft.cadence) {
    case "daily":
      return { type: "fixed_time", timeOfDay: draft.time };
    case "weekdays":
      return { type: "fixed_time", timeOfDay: draft.time, weekdays: WEEKDAYS };
    case "weekly":
      return draft.weekdays.length === 0
        ? null
        : {
            type: "fixed_time",
            timeOfDay: draft.time,
            weekdays: draft.weekdays.toSorted((a, b) => a - b),
          };
    case "hourly":
      return draft.everyHours >= 1
        ? { type: "interval", everyMs: Math.round(draft.everyHours * 3_600_000) }
        : null;
    case "once": {
      const at = new Date(draft.runAt);
      return Number.isNaN(at.getTime()) || at.getTime() <= Date.now()
        ? null
        : { type: "once", runAt: at.toISOString() };
    }
  }
}

const pad = (value: number) => String(value).padStart(2, "0");

function toDateTimeLocal(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function routineDraftFromSchedule(
  schedule: ScheduledTask["schedule"] | null,
  now: Date = new Date(),
): RoutineScheduleDraft {
  const tomorrowNine = new Date(now);
  tomorrowNine.setDate(now.getDate() + 1);
  tomorrowNine.setHours(9, 0, 0, 0);
  const base: RoutineScheduleDraft = {
    cadence: "weekdays",
    time: "09:00",
    weekdays: [1],
    everyHours: 4,
    runAt: toDateTimeLocal(tomorrowNine),
  };
  if (schedule === null || schedule.type === "webhook") return base;
  if (schedule.type === "once") {
    return { ...base, cadence: "once", runAt: toDateTimeLocal(new Date(schedule.runAt)) };
  }
  if (schedule.type === "interval") {
    return { ...base, cadence: "hourly", everyHours: Math.max(1, schedule.everyMs / 3_600_000) };
  }
  const [hour = "9", minute = "00"] = schedule.timeOfDay.split(":");
  const time = `${pad(Number(hour))}:${minute}`;
  const days = [...new Set(schedule.weekdays ?? [])].toSorted((a, b) => a - b);
  if (days.length === 0 || days.length === 7) return { ...base, cadence: "daily", time };
  if (days.join() === WEEKDAYS.join()) return { ...base, cadence: "weekdays", time };
  return { ...base, cadence: "weekly", time, weekdays: days };
}

/** Intervals shorter than a day show once a day on the calendar instead of once per run. */
export const DENSE_INTERVAL_MS = 86_400_000;

/**
 * When an enabled routine will run in `[from, to)`, counted from now. Fixed times are read in this
 * device's zone, which is the server's own on a desktop install.
 */
export function routineRunsBetween(
  task: Pick<ScheduledTask, "enabled" | "schedule" | "nextRunAt">,
  from: Date,
  to: Date,
  now: Date = new Date(),
  limit = 400,
): Date[] {
  if (!task.enabled) return [];
  const start = Math.max(from.getTime(), now.getTime());
  const end = to.getTime();
  if (start >= end) return [];
  const { schedule } = task;
  if (schedule.type === "webhook") return [];
  if (schedule.type === "once") {
    const at = Date.parse(schedule.runAt);
    return at >= start && at < end ? [new Date(at)] : [];
  }
  if (schedule.type === "interval") {
    const every = Math.max(schedule.everyMs, 60_000);
    const anchor = task.nextRunAt ? Date.parse(task.nextRunAt) : now.getTime() + every;
    const skip = anchor < start ? Math.ceil((start - anchor) / every) : 0;
    const runs: Date[] = [];
    for (let at = anchor + skip * every; at < end && runs.length < limit; at += every) {
      runs.push(new Date(at));
    }
    return runs;
  }
  const [hour, minute] = schedule.timeOfDay.split(":").map(Number);
  const days =
    schedule.weekdays && schedule.weekdays.length > 0 ? new Set(schedule.weekdays) : null;
  const runs: Date[] = [];
  const day = new Date(start);
  day.setHours(0, 0, 0, 0);
  while (day.getTime() < end && runs.length < limit) {
    const at = new Date(day);
    at.setHours(hour ?? 0, minute ?? 0, 0, 0);
    if (at.getTime() >= start && at.getTime() < end && (days === null || days.has(at.getDay()))) {
      runs.push(at);
    }
    day.setDate(day.getDate() + 1);
  }
  return runs;
}

export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function startOfDay(date: Date): Date {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** The first day shown for a month: the Sunday or Monday on or before the 1st. */
export function monthGridStart(month: Date, weekStartsOn: 0 | 1): Date {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  return addDays(first, -((first.getDay() - weekStartsOn + 7) % 7));
}

export function weekStart(date: Date, weekStartsOn: 0 | 1): Date {
  const day = startOfDay(date);
  return addDays(day, -((day.getDay() - weekStartsOn + 7) % 7));
}

/** "Today 6:53 PM", "Tomorrow 9:00 AM", or "Mon 9:00 AM" within a week, else a short date. */
export function whenLabel(at: Date, now: Date, locale: string): string {
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
  const days = Math.round((startOfDay(at).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (days === 0 || days === 1) {
    const word = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
    return `${word.charAt(0).toLocaleUpperCase(locale)}${word.slice(1)} ${time}`;
  }
  const day = new Intl.DateTimeFormat(
    locale,
    days > 1 && days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" },
  ).format(at);
  return `${day} ${time}`;
}

/** Whole hours read as hours; anything else in minutes. */
export function intervalHours(everyMs: number): number | null {
  const hours = everyMs / 3_600_000;
  return Number.isInteger(hours) ? hours : null;
}
