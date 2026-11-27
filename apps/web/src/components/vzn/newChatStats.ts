import type { VznChat, VznLimitWindow, VznUsageData } from "./mods/useVznData";

export function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Days in a row, ending today (or yesterday, so a streak isn't lost before today's first chat). */
export function streakDays(activeDays: ReadonlySet<string>, now: Date): number {
  const cursor = new Date(now);
  if (!activeDays.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (activeDays.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function activeDaySet(
  usage: VznUsageData | null,
  chats: ReadonlyArray<Pick<VznChat, "createdAt" | "updatedAt">>,
): Set<string> {
  const days = new Set<string>();
  for (const day of usage?.days ?? []) if (day.tokens > 0) days.add(day.day);
  for (const chat of chats) {
    days.add(dayKey(new Date(chat.createdAt)));
    days.add(dayKey(new Date(chat.updatedAt)));
  }
  return days;
}

/** The last `count` days, oldest first, with each day's tokens (0 when the day had none). */
export function recentDays(usage: VznUsageData | null, now: Date, count: number) {
  const byDay = new Map((usage?.days ?? []).map((day) => [day.day, day] as const));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now);
    date.setDate(date.getDate() - (count - 1 - index));
    const key = dayKey(date);
    return {
      day: key,
      date,
      tokens: byDay.get(key)?.tokens ?? 0,
      costUsd: byDay.get(key)?.costUsd ?? 0,
    };
  });
}

export interface LimitForecast {
  readonly usedPercent: number;
  /** Where usage lands at reset if the pace so far holds. */
  readonly projectedPercent: number | null;
  /** When usage reaches 100% at this pace, if that comes before the reset. */
  readonly runsOutAt: Date | null;
  readonly resetsAt: Date | null;
}

export function forecastLimit(window: VznLimitWindow, now: number): LimitForecast {
  const resetsAt = window.resetsAt ? new Date(window.resetsAt) : null;
  const durationMs = (window.windowMinutes ?? 0) * 60_000;
  if (!resetsAt || !Number.isFinite(resetsAt.getTime()) || durationMs <= 0) {
    return { usedPercent: window.usedPercent, projectedPercent: null, runsOutAt: null, resetsAt };
  }
  const startedAt = resetsAt.getTime() - durationMs;
  const elapsed = Math.min(Math.max(now - startedAt, 0), durationMs);
  if (elapsed < 60_000 || window.usedPercent <= 0) {
    return { usedPercent: window.usedPercent, projectedPercent: null, runsOutAt: null, resetsAt };
  }
  const perMs = window.usedPercent / elapsed;
  const projectedPercent = Math.round(perMs * durationMs);
  const runsOutMs = startedAt + 100 / perMs;
  return {
    usedPercent: window.usedPercent,
    projectedPercent,
    runsOutAt: runsOutMs < resetsAt.getTime() ? new Date(runsOutMs) : null,
    resetsAt,
  };
}

/** The windows worth showing: the shortest session window first, then the weekly one. */
export function headlineLimits(limits: ReadonlyArray<VznLimitWindow>) {
  const session = limits
    .filter((limit) => limit.kind === "session")
    .toSorted((a, b) => b.usedPercent - a.usedPercent)[0];
  const weekly = limits
    .filter((limit) => limit.kind === "weekly")
    .toSorted((a, b) => b.usedPercent - a.usedPercent)[0];
  return { session: session ?? null, weekly: weekly ?? null };
}

export function topCounts(
  chats: ReadonlyArray<VznChat>,
  key: "agent" | "project",
  since: number,
  limit = 3,
) {
  const counts = new Map<string, number>();
  for (const chat of chats) {
    const name = chat[key];
    if (!name || Date.parse(chat.updatedAt) < since) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}
