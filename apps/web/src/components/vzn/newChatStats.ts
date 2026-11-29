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

export type LevelTier = "bronze" | "silver" | "gold" | "diamond" | "mythic";

export type RankTier =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond"
  | "ruby"
  | "emerald"
  | "mythic"
  | "legendary"
  | "cosmic";

const RANK_TIERS: ReadonlyArray<RankTier> = [
  "bronze",
  "silver",
  "gold",
  "platinum",
  "diamond",
  "ruby",
  "emerald",
  "mythic",
  "legendary",
  "cosmic",
];

/** 100 titles, one per 10 levels; each tier of 100 levels gets ten. */
const RANK_TITLES: ReadonlyArray<string> = [
  // Bronze
  "Rookie",
  "Button Masher",
  "Copy Paster",
  "Prompt Padawan",
  "Tab Hoarder",
  "Bug Magnet",
  "Script Kiddie",
  "Merge Monkey",
  "Semicolon Sniper",
  "Stack Tracer",
  // Silver
  "Prompt Smith",
  "Byte Knight",
  "Loop Rider",
  "Regex Ranger",
  "Cache Raider",
  "Diff Diver",
  "Commit Cowboy",
  "Branch Bandit",
  "Lint Slayer",
  "Token Tamer",
  // Gold
  "Code Ninja",
  "Refactor Ronin",
  "Hotfix Hero",
  "Pipeline Pilot",
  "Shell Samurai",
  "Kernel Knight",
  "Patch Paladin",
  "API Alchemist",
  "Daemon Hunter",
  "Thread Weaver",
  // Platinum
  "Token Titan",
  "Context Crusher",
  "Agent Wrangler",
  "Crew Commander",
  "Prompt Sorcerer",
  "Model Whisperer",
  "Swarm Captain",
  "Ship Machine",
  "Build Breaker",
  "Deploy Dragon",
  // Diamond
  "Mainframe Mage",
  "Silicon Sage",
  "Logic Lord",
  "Byte Baron",
  "Compile King",
  "Quantum Coder",
  "Data Druid",
  "Vector Viking",
  "Tensor Templar",
  "Matrix Monk",
  // Ruby
  "Neural Overlord",
  "Gradient Ghost",
  "Latent Legend",
  "Attention Archon",
  "Weight Warlock",
  "Inference Emperor",
  "Embedding Elder",
  "Transformer Tyrant",
  "Loss Lich",
  "Epoch Eternal",
  // Emerald
  "Cyber Shogun",
  "Grid Guardian",
  "Neon Nomad",
  "Synth Sovereign",
  "Chrome Champion",
  "Pixel Pharaoh",
  "Glitch God",
  "Circuit Saint",
  "Voltage Viceroy",
  "Photon Prince",
  // Mythic
  "Singularity",
  "Cosmic Compiler",
  "Star Forger",
  "Nebula Navigator",
  "Galaxy Brain",
  "Void Walker",
  "Comet Coder",
  "Orbit Oracle",
  "Supernova Savant",
  "Event Horizon",
  // Legendary
  "Chrono Keeper",
  "Reality Hacker",
  "Dimension Drifter",
  "Multiverse Maker",
  "Infinity Engine",
  "Omega Operator",
  "Prime Mover",
  "Eternal Engineer",
  "Paradox Prophet",
  "World Builder",
  // Cosmic
  "Demigod",
  "Titan of Tokens",
  "Architect of Everything",
  "The Algorithm",
  "Source Code",
  "Root Access",
  "Kernel of Creation",
  "Big Bang",
  "The Last Prompt",
  "Final Boss",
];

const LEVELS_PER_TITLE = 10;
export const MAX_RANK = RANK_TITLES.length * LEVELS_PER_TITLE;

/** XP needed to reach `level`. Level 1000 takes about three years of busy days. */
export function levelThreshold(level: number): number {
  return Math.round(XP_CURVE * Math.max(0, level - 1) ** 1.5);
}

const XP_CURVE = 47;

/** The title for a level; after level 1000 it keeps counting as "Final Boss +n". */
function rankTitle(level: number): string {
  const last = RANK_TITLES.at(-1) ?? "";
  if (level > MAX_RANK) return `${last} +${level - MAX_RANK}`;
  return RANK_TITLES[Math.floor((level - 1) / LEVELS_PER_TITLE)] ?? last;
}

export interface Level {
  readonly level: number;
  readonly title: string;
  /** The next different title, and the XP still needed to reach it. */
  readonly nextTitle: string;
  readonly toNextTitle: number;
  readonly tier: RankTier;
  /** 0 to 1, how far through this level. */
  readonly progress: number;
  readonly toNext: number;
}

export function levelFor(xp: number): Level {
  let level = Math.max(1, Math.floor((Math.max(0, xp) / XP_CURVE) ** (2 / 3)) + 1);
  while (level > 1 && xp < levelThreshold(level)) level -= 1;
  while (xp >= levelThreshold(level + 1)) level += 1;
  const floor = levelThreshold(level);
  const ceiling = levelThreshold(level + 1);
  const nextTitleLevel =
    level >= MAX_RANK
      ? level + 1
      : (Math.floor((level - 1) / LEVELS_PER_TITLE) + 1) * LEVELS_PER_TITLE + 1;
  return {
    level,
    title: rankTitle(level),
    nextTitle: rankTitle(nextTitleLevel),
    toNextTitle: Math.max(0, levelThreshold(nextTitleLevel) - xp),
    tier: RANK_TIERS[Math.min(RANK_TIERS.length - 1, Math.floor((level - 1) / 100))] ?? "cosmic",
    progress: Math.min(1, Math.max(0, (xp - floor) / (ceiling - floor))),
    toNext: Math.max(0, ceiling - xp),
  };
}

/**
 * Usage only covers the last 30 days, so each day's tokens are kept on the device and merged
 * with what usage reports now (the larger count wins for a day seen twice).
 */
export function mergeXpDays(
  stored: Readonly<Record<string, number>>,
  days: ReadonlyArray<{ day: string; tokens: number }>,
): Record<string, number> {
  const merged = { ...stored };
  for (const day of days) {
    if (day.tokens > (merged[day.day] ?? 0)) merged[day.day] = day.tokens;
  }
  return merged;
}

export interface XpInput {
  /** Tokens per day key, all the days known. */
  readonly tokensByDay: Readonly<Record<string, number>>;
  readonly chats: ReadonlyArray<Pick<VznChat, "createdAt" | "agent">>;
  /** Badge levels earned, summed across the shelf. */
  readonly badgeLevels: number;
}

export interface Xp {
  readonly total: number;
  readonly days: number;
  readonly chats: number;
  readonly streaks: number;
  readonly crew: number;
  readonly tokens: number;
  readonly badges: number;
}

/**
 * XP rewards showing up and doing varied work, not raw volume. Per active day: 100 for showing
 * up, 20 per chat (up to 30), 30 per chat handed to an agent (up to 20), 10 per day of the
 * running streak (up to 30), and tokens on a log scale (1M is 50, 1B is about 500).
 * Each badge level adds 250.
 */
export function xpFor(input: XpInput): Xp {
  const chatsByDay = new Map<string, { chats: number; crew: number }>();
  for (const chat of input.chats) {
    const key = dayKey(new Date(chat.createdAt));
    const entry = chatsByDay.get(key) ?? { chats: 0, crew: 0 };
    entry.chats += 1;
    if (chat.agent) entry.crew += 1;
    chatsByDay.set(key, entry);
  }
  const active = new Set([
    ...Object.keys(input.tokensByDay).filter((key) => (input.tokensByDay[key] ?? 0) > 0),
    ...chatsByDay.keys(),
  ]);
  const xp = { days: 0, chats: 0, streaks: 0, crew: 0, tokens: 0 };
  let streak = 0;
  let previous: string | null = null;
  for (const key of [...active].toSorted()) {
    const [year, month, date] = key.split("-").map(Number);
    const yesterday = new Date(year ?? 0, (month ?? 1) - 1, (date ?? 1) - 1);
    streak = previous === dayKey(yesterday) ? streak + 1 : 1;
    previous = key;
    const day = chatsByDay.get(key) ?? { chats: 0, crew: 0 };
    xp.days += 100;
    xp.chats += 20 * Math.min(day.chats, 30);
    xp.crew += 30 * Math.min(day.crew, 20);
    xp.streaks += 10 * Math.min(streak, 30);
    xp.tokens += Math.round(50 * Math.log2(1 + (input.tokensByDay[key] ?? 0) / 1_000_000));
  }
  const badges = 250 * input.badgeLevels;
  return {
    ...xp,
    badges,
    total: xp.days + xp.chats + xp.crew + xp.streaks + xp.tokens + badges,
  };
}

export type BadgeId =
  | "streak"
  | "big-day"
  | "combo"
  | "marathon"
  | "night-owl"
  | "crew-boss"
  | "cache-wizard"
  | "veteran";

const BADGE_TIERS: ReadonlyArray<LevelTier> = ["bronze", "silver", "gold", "diamond", "mythic"];

/** Each badge is a different kind of challenge, levelled from `first` to `last` over 20 steps. */
const BADGE_RANGES: Record<BadgeId, { first: number; last: number; linear?: boolean }> = {
  // Consistency: days in a row.
  streak: { first: 3, last: 365 },
  // Volume: tokens in one day.
  "big-day": { first: 5_000_000, last: 5_000_000_000 },
  // Burst: chats started in one day.
  combo: { first: 5, last: 200 },
  // Endurance: hours one chat stayed alive.
  marathon: { first: 2, last: 336 },
  // Timing: chats started between midnight and 5 AM.
  "night-owl": { first: 1, last: 1000 },
  // Delegation: chats handed to an agent.
  "crew-boss": { first: 5, last: 5000 },
  // Efficiency: share of tokens served from cache, in percent.
  "cache-wizard": { first: 70, last: 99, linear: true },
  // Loyalty: chats started, ever.
  veteran: { first: 10, last: 10_000 },
};

export const LEVELS_PER_TIER = 4;
export const MAX_BADGE_LEVEL = BADGE_TIERS.length * LEVELS_PER_TIER;

function roundNicely(value: number): number {
  if (value < 10) return Math.round(value);
  const magnitude = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / magnitude) * magnitude;
}

/** The 20 goals for a badge, easiest first, rounded to friendly numbers and always rising. */
export function badgeGoals(id: BadgeId): ReadonlyArray<number> {
  const { first, last, linear } = BADGE_RANGES[id];
  const goals: number[] = [];
  for (let step = 0; step < MAX_BADGE_LEVEL; step += 1) {
    const t = step / (MAX_BADGE_LEVEL - 1);
    const raw = linear ? first + (last - first) * t : first * (last / first) ** t;
    goals.push(Math.max(roundNicely(raw), (goals.at(-1) ?? 0) + 1));
  }
  return goals;
}

export interface BadgeInput {
  readonly chats: ReadonlyArray<Pick<VznChat, "createdAt" | "updatedAt" | "agent">>;
  readonly bestStreak: number;
  readonly peakDayTokens: number;
  /** 0 to 100. */
  readonly cacheSharePercent: number;
}

export interface Badge {
  readonly id: BadgeId;
  /** 0 (locked) to MAX_BADGE_LEVEL. */
  readonly level: number;
  readonly tier: LevelTier | null;
  /** 1 to LEVELS_PER_TIER within the tier, e.g. the 3 in Gold III. */
  readonly step: number;
  readonly value: number;
  /** The goal for the next level, or null at max level. */
  readonly next: number | null;
}

export function badgeLevel(id: BadgeId, value: number): Badge {
  const goals = badgeGoals(id);
  const level = goals.filter((goal) => value >= goal).length;
  return {
    id,
    level,
    tier: level > 0 ? (BADGE_TIERS[Math.floor((level - 1) / LEVELS_PER_TIER)] ?? null) : null,
    step: level > 0 ? ((level - 1) % LEVELS_PER_TIER) + 1 : 0,
    value,
    next: goals[level] ?? null,
  };
}

/** The badge shelf, in display order. Everything is derived from data VZN already has. */
export function badges(input: BadgeInput): ReadonlyArray<Badge> {
  let night = 0;
  let withAgent = 0;
  let longestHours = 0;
  const perDay = new Map<string, number>();
  for (const chat of input.chats) {
    const created = new Date(chat.createdAt);
    if (created.getHours() < 5) night += 1;
    if (chat.agent) withAgent += 1;
    const key = dayKey(created);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
    const hours = (Date.parse(chat.updatedAt) - created.getTime()) / 3_600_000;
    if (Number.isFinite(hours)) longestHours = Math.max(longestHours, hours);
  }
  return [
    badgeLevel("streak", input.bestStreak),
    badgeLevel("big-day", input.peakDayTokens),
    badgeLevel("combo", Math.max(0, ...perDay.values())),
    badgeLevel("marathon", Math.floor(longestHours)),
    badgeLevel("night-owl", night),
    badgeLevel("crew-boss", withAgent),
    badgeLevel("cache-wizard", Math.round(input.cacheSharePercent)),
    badgeLevel("veteran", input.chats.length),
  ];
}

/** Dots lit (0 to `rows`) for each day, scaled to the busiest day. A day with any use lights one. */
export function dotHeights(tokens: ReadonlyArray<number>, rows: number): ReadonlyArray<number> {
  const peak = Math.max(0, ...tokens);
  if (peak <= 0) return tokens.map(() => 0);
  return tokens.map((value) => (value <= 0 ? 0 : Math.max(1, Math.round((value / peak) * rows))));
}
