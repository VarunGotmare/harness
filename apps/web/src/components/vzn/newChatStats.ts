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

/** The longest run of active days in the set. */
export function bestStreak(activeDays: ReadonlySet<string>): number {
  const sorted = [...activeDays].toSorted();
  let best = 0;
  let run = 0;
  let previous: Date | null = null;
  for (const key of sorted) {
    const [year, month, day] = key.split("-").map(Number);
    const date = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
    const next = previous ? new Date(previous) : null;
    next?.setDate(next.getDate() + 1);
    run = next && dayKey(next) === key ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }
  return best;
}

const LEVEL_TITLES = [
  "Rookie",
  "Button Masher",
  "Prompt Smith",
  "Byte Knight",
  "Code Ninja",
  "Token Titan",
  "Mainframe Mage",
  "Neural Overlord",
  "Singularity",
  "Final Boss",
] as const;

export type LevelTier = "bronze" | "silver" | "gold" | "diamond" | "mythic";

/** Tokens needed to reach `level`: 0, 200K, 600K, 1.4M, 3M… doubling the step each time. */
export function levelThreshold(level: number): number {
  return 200_000 * (2 ** Math.max(0, level - 1) - 1);
}

export interface Level {
  readonly level: number;
  readonly title: string;
  readonly nextTitle: string;
  readonly tier: LevelTier;
  /** 0 to 1, how far through this level. */
  readonly progress: number;
  readonly toNext: number;
}

export function levelFor(tokens: number): Level {
  let level = 1;
  while (level < 99 && tokens >= levelThreshold(level + 1)) level += 1;
  const floor = levelThreshold(level);
  const ceiling = levelThreshold(level + 1);
  const titleFor = (n: number) =>
    LEVEL_TITLES[Math.min(n, LEVEL_TITLES.length) - 1] ?? "Final Boss";
  const tiers: ReadonlyArray<LevelTier> = ["bronze", "silver", "gold", "diamond", "mythic"];
  return {
    level,
    title: titleFor(level),
    nextTitle: titleFor(level + 1),
    tier: tiers[Math.min(tiers.length - 1, Math.floor((level - 1) / 2))] ?? "mythic",
    progress: Math.min(1, Math.max(0, (tokens - floor) / (ceiling - floor))),
    toNext: Math.max(0, ceiling - tokens),
  };
}

export type BadgeId =
  | "first-chat"
  | "streak-3"
  | "streak-7"
  | "streak-30"
  | "million-day"
  | "night-owl"
  | "crew-boss"
  | "century";

export interface BadgeInput {
  readonly chats: ReadonlyArray<Pick<VznChat, "createdAt" | "agent">>;
  readonly bestStreak: number;
  readonly peakDayTokens: number;
}

export interface Badge {
  readonly id: BadgeId;
  readonly earned: boolean;
  /** How close you are, e.g. "4 / 7", when it isn't earned yet. */
  readonly progress: string | null;
}

/** The badge shelf, in display order. Everything is derived from data VZN already has. */
export function badges(input: BadgeInput): ReadonlyArray<Badge> {
  const agents = new Set(input.chats.flatMap((chat) => (chat.agent ? [chat.agent] : [])));
  const nightOwl = input.chats.some((chat) => {
    const hour = new Date(chat.createdAt).getHours();
    return hour >= 0 && hour < 5;
  });
  const count = (have: number, need: number): Badge["progress"] =>
    have >= need ? null : `${Math.floor(have)} / ${need}`;
  const make = (id: BadgeId, earned: boolean, progress: string | null = null): Badge => ({
    id,
    earned,
    progress: earned ? null : progress,
  });
  return [
    make("first-chat", input.chats.length > 0),
    make("streak-3", input.bestStreak >= 3, count(input.bestStreak, 3)),
    make("streak-7", input.bestStreak >= 7, count(input.bestStreak, 7)),
    make("million-day", input.peakDayTokens >= 1_000_000),
    make("night-owl", nightOwl),
    make("crew-boss", agents.size >= 3, count(agents.size, 3)),
    make("century", input.chats.length >= 100, count(input.chats.length, 100)),
    make("streak-30", input.bestStreak >= 30, count(input.bestStreak, 30)),
  ];
}

/** Dots lit (0 to `rows`) for each day, scaled to the busiest day. A day with any use lights one. */
export function dotHeights(tokens: ReadonlyArray<number>, rows: number): ReadonlyArray<number> {
  const peak = Math.max(0, ...tokens);
  if (peak <= 0) return tokens.map(() => 0);
  return tokens.map((value) => (value <= 0 ? 0 : Math.max(1, Math.round((value / peak) * rows))));
}
