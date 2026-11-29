import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { type CSSProperties, useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useVznData, type VznLimitWindow } from "./mods/useVznData";
import {
  activeDaySet,
  type Badge,
  type BadgeId,
  type LevelTier,
  badges,
  bestStreak,
  dayKey,
  dotHeights,
  forecastLimit,
  headlineLimits,
  levelFor,
  recentDays,
  streakDays,
} from "./newChatStats";
import { AgentFace } from "./AgentFace";
import { type AgentState, leadAgent, type VznAgent } from "./agents";
import { useVznPrefs } from "./vznPrefs";

/** Each row is a string; a letter picks a colour from the palette and "." is empty. */
type Sprite = ReadonlyArray<string>;

function spriteCells(sprite: Sprite) {
  return sprite.flatMap((row, y) => [...row].map((color, x) => ({ id: `${x}:${y}`, color, x, y })));
}

function wordsOf(line: string) {
  return line.split(" ").map((word, index) => ({ id: `${index}:${word}`, word, index }));
}

function Pixels({
  sprite,
  palette,
  size,
  className,
  style,
}: {
  readonly sprite: Sprite;
  readonly palette: Readonly<Record<string, string>>;
  readonly size: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const width = sprite[0]?.length ?? 0;
  const height = sprite.length;
  return (
    <svg
      aria-hidden
      className={cn("shrink-0", className)}
      height={(size * height) / Math.max(width, height)}
      shapeRendering="crispEdges"
      style={style}
      viewBox={`0 0 ${width} ${height}`}
      width={(size * width) / Math.max(width, height)}
    >
      {spriteCells(sprite).map((cell) =>
        palette[cell.color] ? (
          <rect
            fill={palette[cell.color]}
            height="1"
            key={cell.id}
            width="1"
            x={cell.x}
            y={cell.y}
          />
        ) : null,
      )}
    </svg>
  );
}

const FLAME: Sprite = [
  "....a.......",
  "....aa......",
  "...aaa..a...",
  "...aaaa.aa..",
  "..aabaaaaa..",
  "..abbbaaaa..",
  ".aabbbbaaaa.",
  ".abbccbbbaa.",
  ".abbcccbbba.",
  "aabbccccbbaa",
  "abbcccccbbba",
  "abbcccccbbba",
  ".abbcccbbba.",
  "..aabbbbaa..",
];

const LIT_FLAME = { a: "#ff8a3d", b: "#ffb547", c: "#fff1a8" };
const COLD_FLAME = {
  a: "color-mix(in srgb, var(--muted-foreground) 55%, transparent)",
  b: "color-mix(in srgb, var(--muted-foreground) 35%, transparent)",
  c: "color-mix(in srgb, var(--muted-foreground) 20%, transparent)",
};

const BADGE_ART: Record<BadgeId, { readonly hue: string; readonly sprite: Sprite }> = {
  "first-chat": {
    hue: "#5b8cff",
    sprite: [".aaaaa.", "aaaaaaa", "abababa", "aaaaaaa", ".aaaaa.", ".a.....", "a......"],
  },
  "streak-3": {
    hue: "#ffb547",
    sprite: ["...a...", "..aa.a.", "..aaaa.", ".aabaa.", "aabbbaa", "abbbbba", ".abbba."],
  },
  "streak-7": {
    hue: "#ff7a45",
    sprite: ["aaaaaaa", "abbbbba", "a....a.", "....a..", "...a...", "..a....", "..a...."],
  },
  "million-day": {
    hue: "#a98bff",
    sprite: ["aaaaaaa", "a.aaa.a", "a.aaa.a", ".aaaaa.", "..aaa..", "...a...", "..aaa.."],
  },
  "night-owl": {
    hue: "#ff6fb1",
    sprite: ["a.....a", "aaaaaaa", "abaaaba", "aaaaaaa", "aa.a.aa", ".aaaaa.", "..a.a.."],
  },
  "crew-boss": {
    hue: "#3fd68b",
    sprite: ["a..a..a", "aa.a.aa", "aaaaaaa", "abaaaba", "aaaaaaa", ".aaaaa.", "......."],
  },
  century: {
    hue: "#5bd6ff",
    sprite: ["a.aa.aa", "aabbabb", "a.abaab", "a.abaab", "a.abaab", "aaaabba", "......."],
  },
  "streak-30": {
    hue: "#ffd25b",
    sprite: [".aaaaa.", "aabbbaa", "abbbbba", "abbbbba", ".abbba.", "..aaa..", ".aaaaa."],
  },
};

function Card({
  label,
  aside,
  children,
  className,
}: {
  readonly label?: React.ReactNode;
  readonly aside?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-xl border bg-card/60 p-3 transition-colors hover:border-foreground/15",
        className,
      )}
    >
      {label || aside ? (
        <header className="mb-2 flex items-baseline justify-between gap-2">
          {label ? <h3 className="vzn-stat-label truncate">{label}</h3> : <span />}
          {aside ? <span className="vzn-stat-label shrink-0 truncate">{aside}</span> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

const CROWN: Sprite = ["a.a.a", "aaaaa", "abaab", "aaaaa"];

const SHIELD: Sprite = [
  ".aaaaaaaaa.",
  "abbbbbbbbba",
  "abbbbbbbbba",
  "abbbbbbbbba",
  "abbbbbbbbba",
  "abbbbbbbbba",
  "abbbbbbbbba",
  ".abbbbbbba.",
  ".abbbbbbba.",
  "..abbbbba..",
  "...abbba...",
  "....aaa....",
];

const TIERS: Record<LevelTier, { readonly light: string; readonly dark: string }> = {
  bronze: { light: "#e0975a", dark: "#8a5228" },
  silver: { light: "#d5dce6", dark: "#7d8798" },
  gold: { light: "#ffd25b", dark: "#b8861f" },
  diamond: { light: "#6fe3ff", dark: "#2a86c4" },
  mythic: { light: "#ff7fc0", dark: "#7c4dff" },
};

const DEFAULT_HOST = { hex: "#f5c84c", faceId: "smile", name: "VZN" } as const;

/** Your lead agent hosts the HUD from a slim strip: its face reacts to your day and it says the headline. */
function HostStrip({
  host,
  state,
  line,
}: {
  readonly host: Pick<VznAgent, "hex" | "faceId"> &
    Partial<Pick<VznAgent, "shapeId" | "accessoryId">> & { readonly name: string };
  readonly state: AgentState;
  readonly line: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-1">
      <AgentFace agent={host} animated size={26} state={state} />
      <span className="vzn-stat-label shrink-0">{host.name}</span>
      <div className="vzn-bubble relative min-w-0 rounded-lg border bg-card/60 px-2.5 py-1 text-xs leading-snug">
        {wordsOf(line).map((item) => (
          <span
            className="vzn-word"
            key={item.id}
            style={{ animationDelay: `${150 + item.index * 45}ms` }}
          >
            {item.word}{" "}
          </span>
        ))}
      </div>
    </div>
  );
}

function StreakCard({
  streak,
  week,
}: {
  readonly streak: number;
  readonly week: ReadonlyArray<{ day: string; active: boolean; today: boolean }>;
}) {
  const gt = useGT();
  const lit = streak > 0;
  const todayDone = week.at(-1)?.active ?? false;
  return (
    <Card className="flex items-center gap-3">
      <Pixels
        className={cn(lit && "vzn-flame")}
        palette={lit ? LIT_FLAME : COLD_FLAME}
        size={40}
        sprite={FLAME}
      />
      <div className="min-w-0">
        <div className="flex items-baseline gap-1.5">
          <span className="font-semibold text-2xl tabular-nums leading-none">{streak}</span>
          <span className="truncate text-muted-foreground text-sm">{gt("day streak")}</span>
        </div>
        <div className="mt-1.5 flex gap-1" aria-hidden>
          {week.map((day, index) => (
            <span
              className={cn(
                "vzn-pop size-2.5 rounded-xs",
                day.active ? "vzn-streak-on" : "bg-foreground/10",
                day.today && !day.active && "vzn-streak-today",
              )}
              key={day.day}
              style={{ animationDelay: `${index * 50}ms` }}
            />
          ))}
        </div>
        <div className="mt-1 truncate text-muted-foreground text-xs">
          {!lit
            ? gt("Chat today to light it")
            : todayDone
              ? gt("Today counted")
              : gt("Chat today to keep it")}
        </div>
      </div>
    </Card>
  );
}

const XP_BLOCKS = 16;

function LevelCard({ tokens }: { readonly tokens: number }) {
  const gt = useGT();
  const level = levelFor(tokens);
  const tier = TIERS[level.tier];
  const filled = Math.max(1, Math.round(level.progress * XP_BLOCKS));
  return (
    <Card className="flex items-center gap-3">
      <div className="relative grid shrink-0 place-items-center">
        <Pixels
          className="vzn-emblem"
          palette={{ a: tier.light, b: tier.dark }}
          size={46}
          sprite={SHIELD}
        />
        <span
          className="absolute top-[9px] font-bold font-mono text-base text-white"
          style={{ textShadow: `0 1px 0 ${tier.dark}` }}
        >
          {level.level}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="vzn-stat-label" style={{ color: tier.light }}>
          {gt("Rank {level} · {tier}", { level: level.level, tier: level.tier })}
        </div>
        <div className="truncate font-semibold text-base leading-tight">{level.title}</div>
        <div
          className="mt-1.5 flex gap-0.5"
          role="progressbar"
          aria-label={gt("Progress to the next rank")}
          aria-valuenow={Math.round(level.progress * 100)}
        >
          {Array.from({ length: XP_BLOCKS }, (_, index) => (
            <span
              className={cn("vzn-pop h-2 flex-1 rounded-xs", index >= filled && "bg-foreground/8")}
              key={index}
              style={
                index < filled
                  ? {
                      background: tier.light,
                      boxShadow: `0 0 6px color-mix(in srgb, ${tier.light} 55%, transparent)`,
                      animationDelay: `${300 + index * 40}ms`,
                    }
                  : undefined
              }
            />
          ))}
        </div>
        <div className="mt-1 truncate text-muted-foreground text-xs">
          {gt("{tokens} XP to {next}", {
            tokens: formatTokens(level.toNext),
            next: level.nextTitle,
          })}
        </div>
      </div>
    </Card>
  );
}

function timeLabel(date: Date, locale: string) {
  return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

function LimitCard({
  window,
  now,
}: {
  readonly window: VznLimitWindow | null;
  readonly now: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  if (!window) {
    return (
      <Card label={gt("Plan limit")}>
        <div className="flex justify-between gap-0.75" aria-hidden>
          {Array.from({ length: 10 }, (_, index) => (
            <span className="size-3 rounded-full bg-foreground/8" key={index} />
          ))}
        </div>
        <div className="mt-1.5 text-muted-foreground text-xs">
          <T>Shows once Claude reports it</T>
        </div>
      </Card>
    );
  }
  const forecast = forecastLimit(window, now);
  const left = Math.max(0, Math.min(100, Math.round(100 - forecast.usedPercent)));
  const litDots = Math.round(left / 10);
  const tone = left <= 15 ? "var(--destructive)" : left <= 40 ? "var(--warning)" : "var(--success)";
  const pace =
    forecast.runsOutAt !== null
      ? gt("Runs out {time}", { time: timeLabel(forecast.runsOutAt, locale) })
      : forecast.resetsAt
        ? gt("Resets {time}", { time: timeLabel(forecast.resetsAt, locale) })
        : gt("On pace");
  return (
    <Card
      label={window.label}
      aside={<span style={{ color: tone }}>{gt("{percent}% left", { percent: left })}</span>}
    >
      <div
        className="flex justify-between gap-0.75"
        role="meter"
        aria-label={window.label}
        aria-valuenow={left}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {Array.from({ length: 10 }, (_, index) => {
          const on = index < litDots;
          return (
            <span
              className={cn("vzn-pop size-3 rounded-full", !on && "bg-foreground/8")}
              key={index}
              style={
                on
                  ? {
                      background: tone,
                      boxShadow: `0 0 6px color-mix(in srgb, ${tone} 60%, transparent)`,
                      animationDelay: `${index * 60}ms`,
                    }
                  : undefined
              }
            />
          );
        })}
      </div>
      <div
        className={cn(
          "mt-1.5 truncate text-xs",
          forecast.runsOutAt !== null ? "text-warning" : "text-muted-foreground",
        )}
      >
        {pace}
      </div>
    </Card>
  );
}

const ROWS = 11;

/** Meter colours from the bottom row up, like a stereo's level meter. */
function meterColor(row: number) {
  const level = row / ROWS;
  if (level < 0.4) return "var(--primary)";
  if (level < 0.65) return "#a98bff";
  if (level < 0.9) return "#ff6fb1";
  return "#ffb547";
}

function DaysCard({
  days,
  totalTokens,
  totalCost,
}: {
  readonly days: ReadonlyArray<{ day: string; date: Date; tokens: number }>;
  readonly totalTokens: number;
  readonly totalCost: string | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const heights = dotHeights(
    days.map((day) => day.tokens),
    ROWS,
  );
  const best = days.reduce(
    (top, day, index) => (day.tokens > (days[top]?.tokens ?? 0) ? index : top),
    0,
  );
  const hasBest = (days[best]?.tokens ?? 0) > 0;
  return (
    <Card
      label={gt("Last 14 days")}
      aside={
        <Link to="/usage" className="hover:text-foreground">
          {[formatTokens(totalTokens), totalCost].filter(Boolean).join(" · ")} →
        </Link>
      }
    >
      <div
        className="flex items-end gap-px"
        role="img"
        aria-label={gt("Tokens per day, last 14 days")}
      >
        {days.map((day, column) => {
          const lit = heights[column] ?? 0;
          const today = column === days.length - 1;
          return (
            <Tooltip key={day.day}>
              <TooltipTrigger
                render={
                  <div
                    className={cn(
                      "group/day grid min-w-0 flex-1 cursor-default justify-items-center gap-0.5 rounded-xs px-0.75 py-0.5 hover:bg-foreground/6",
                      today && "bg-foreground/4",
                    )}
                  />
                }
              >
                <span className="grid h-2 place-items-end">
                  {hasBest && column === best ? (
                    <Pixels
                      className="vzn-crown"
                      palette={{ a: "#ffd25b", b: "#ff6fb1" }}
                      size={10}
                      sprite={CROWN}
                    />
                  ) : null}
                </span>
                {Array.from({ length: ROWS }, (_, index) => {
                  const row = ROWS - 1 - index;
                  const on = row < lit;
                  const cap = on && row === lit - 1;
                  return (
                    <span
                      className={cn(
                        "block h-[5px] w-full rounded-xs transition-[scale] group-hover/day:scale-x-110",
                        on ? "vzn-rise" : "bg-foreground/7",
                      )}
                      key={row}
                      style={
                        on
                          ? {
                              background: cap && today ? "var(--foreground)" : meterColor(row),
                              opacity: today || cap ? 1 : 0.78,
                              boxShadow:
                                today || cap
                                  ? `0 0 7px color-mix(in srgb, ${meterColor(row)} 70%, transparent)`
                                  : undefined,
                              animationDelay: `${column * 30 + row * 40}ms`,
                            }
                          : undefined
                      }
                    />
                  );
                })}
                <span
                  className={cn(
                    "mt-0.5 font-mono text-3xs leading-none",
                    today ? "text-foreground" : "text-muted-foreground/70",
                  )}
                >
                  {day.date.toLocaleDateString(locale, { weekday: "narrow" })}
                </span>
              </TooltipTrigger>
              <TooltipPopup>
                <span className="text-muted-foreground">
                  {day.date.toLocaleDateString(locale, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                </span>{" "}
                <span className="tabular-nums">{formatTokens(day.tokens)}</span>
                {hasBest && column === best ? (
                  <span className="text-muted-foreground"> · {gt("best day")}</span>
                ) : null}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </Card>
  );
}

const SEEN_KEY = "vzn:seen-badges";

function readSeen(): Set<string> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

function useBadgeCopy(): Record<BadgeId, { name: string; how: string }> {
  const gt = useGT();
  return {
    "first-chat": { name: gt("Hello world"), how: gt("Start your first chat") },
    "streak-3": { name: gt("On a roll"), how: gt("Chat 3 days in a row") },
    "streak-7": { name: gt("Full week"), how: gt("Chat 7 days in a row") },
    "million-day": { name: gt("Million-token day"), how: gt("Use 1M tokens in one day") },
    "night-owl": { name: gt("Night owl"), how: gt("Start a chat between midnight and 5 AM") },
    "crew-boss": { name: gt("Crew boss"), how: gt("Give work to 3 different agents") },
    century: { name: gt("Century"), how: gt("Start 100 chats") },
    "streak-30": { name: gt("Unstoppable"), how: gt("Chat 30 days in a row") },
  };
}

/** Badges earned since the last visit; the first visit marks everything seen. */
function useFreshBadges(earnedIds: ReadonlyArray<BadgeId>): ReadonlySet<BadgeId> {
  const [fresh] = useState(() => {
    const seen = readSeen();
    return new Set(seen ? earnedIds.filter((id) => !seen.has(id)) : []);
  });
  const earnedKey = earnedIds.join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers seen badges in localStorage, an external store
  useEffect(() => {
    try {
      const seen = readSeen() ?? new Set<string>();
      for (const id of earnedKey.split(",")) if (id) seen.add(id);
      localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
    } catch {
      // Storage can be unavailable; badges then just never shimmer.
    }
  }, [earnedKey]);
  return fresh;
}

function BadgeShelf({
  shelf,
  fresh,
}: {
  readonly shelf: ReadonlyArray<Badge>;
  readonly fresh: ReadonlySet<BadgeId>;
}) {
  const gt = useGT();
  const copy = useBadgeCopy();
  const earned = shelf.filter((badge) => badge.earned).length;
  return (
    <Card label={gt("Badges")} aside={gt("{earned} / {total}", { earned, total: shelf.length })}>
      <div className="grid grid-cols-4 gap-1.5">
        {shelf.map((badge, index) => {
          const art = BADGE_ART[badge.id];
          const isNew = fresh.has(badge.id);
          return (
            <Tooltip key={badge.id}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={copy[badge.id].name}
                    className={cn(
                      "vzn-badge vzn-pop relative grid aspect-[4/3] place-items-center overflow-hidden rounded-lg border bg-background/60 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      !badge.earned && "opacity-35 grayscale",
                      isNew && "vzn-badge-new",
                    )}
                    style={
                      {
                        animationDelay: `${200 + index * 50}ms`,
                        "--badge-hue": art.hue,
                      } as CSSProperties
                    }
                  />
                }
              >
                <Pixels palette={{ a: art.hue, b: "#ffffff" }} size={20} sprite={art.sprite} />
                {isNew ? (
                  <span className="absolute top-0.5 right-0.5 vzn-new-tag rounded-xs px-0.5 font-bold font-mono text-5xs leading-tight">
                    <T>NEW</T>
                  </span>
                ) : null}
              </TooltipTrigger>
              <TooltipPopup>
                <div className="font-medium">{copy[badge.id].name}</div>
                <div className="text-muted-foreground">
                  {[copy[badge.id].how, badge.progress].filter(Boolean).join(" · ")}
                </div>
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </Card>
  );
}

/** The user's own numbers under the composer of a new chat, as a small game HUD. */
export function VznNewChatStats() {
  const gt = useGT();
  const locale = useLocale();
  const prefs = useVznPrefs();
  const data = useVznData();
  const copy = useBadgeCopy();
  const [now] = useState(() => Date.now());

  const today = new Date(now);
  const days = recentDays(data.usage, today, 14);
  const todayTokens = days.at(-1)?.tokens ?? 0;
  const weekAverage = days.slice(-8, -1).reduce((sum, day) => sum + day.tokens, 0) / 7;
  const active = activeDaySet(data.usage, data.threads);
  const streak = streakDays(active, today);
  const week = days.slice(-7).map((day, index) => ({
    day: day.day,
    active: active.has(dayKey(day.date)),
    today: index === 6,
  }));
  const todayActive = week.at(-1)?.active ?? false;
  const { session, weekly } = headlineLimits(data.limits);
  const limit = session ?? weekly;
  const limitLeft = limit ? Math.round(100 - limit.usedPercent) : null;
  const totals = data.usage?.totals;
  const shelf = badges({
    chats: data.threads,
    bestStreak: Math.max(streak, bestStreak(active)),
    peakDayTokens: Math.max(0, ...(data.usage?.days ?? []).map((day) => day.tokens)),
  });
  const fresh = useFreshBadges(shelf.filter((badge) => badge.earned).map((badge) => badge.id));
  if (!prefs.newChatStats) return null;

  const lead = leadAgent(data.agentList);
  const host = lead ? { ...lead, name: lead.label } : DEFAULT_HOST;
  const firstFresh = shelf.find((badge) => fresh.has(badge.id));
  const trend =
    weekAverage > 0 && todayTokens > 0
      ? Math.round(((todayTokens - weekAverage) / weekAverage) * 100)
      : null;

  let state: AgentState = "idle";
  let line: string;
  if (limit && limitLeft !== null && limitLeft <= 15) {
    state = "blocked";
    line = gt("Careful, only {percent}% of your {limit} limit left.", {
      percent: limitLeft,
      limit: limit.label,
    });
  } else if (firstFresh) {
    state = "needs-you";
    line = gt("New badge unlocked: {badge}!", { badge: copy[firstFresh.id].name });
  } else if (todayActive && streak > 1) {
    state = "working";
    line =
      trend !== null && trend > 0
        ? gt("Day {streak} in a row! {tokens} today, {percent}% above your average.", {
            streak,
            tokens: formatTokens(todayTokens),
            percent: trend,
          })
        : gt("Day {streak} in a row! {tokens} so far today.", {
            streak,
            tokens: formatTokens(todayTokens),
          });
  } else if (streak > 0) {
    line = gt("Your {streak}-day streak is on the line. One chat keeps it alive.", { streak });
  } else if (todayActive) {
    state = "working";
    line = gt("Good start. Come back tomorrow to begin a streak.");
  } else {
    line = gt("Fresh start. Send me something and I'll light the flame.");
  }

  return (
    <div className="@container grid gap-2 pb-4" data-vzn-new-chat-stats>
      <HostStrip host={host} line={line} state={state} />
      <div className="grid gap-2 @lg:grid-cols-2 @2xl:grid-cols-[1fr_1.35fr_1fr]">
        <StreakCard streak={streak} week={week} />
        <LevelCard tokens={totals?.tokens ?? 0} />
        <div className="@lg:col-span-2 @2xl:col-span-1">
          <LimitCard window={limit} now={now} />
        </div>
      </div>
      <div className="grid gap-2 @lg:grid-cols-[1.6fr_1fr]">
        <DaysCard
          days={days}
          totalTokens={totals?.tokens ?? 0}
          totalCost={totals ? formatUsd(totals.costUsd, locale) : null}
        />
        <BadgeShelf fresh={fresh} shelf={shelf} />
      </div>
    </div>
  );
}
