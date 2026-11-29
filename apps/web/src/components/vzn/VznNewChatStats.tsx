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
  mergeXpDays,
  type RankTier,
  xpFor,
  LEVELS_PER_TIER,
  MAX_BADGE_LEVEL,
  badges,
  bestStreak,
  dayKey,
  dotHeights,
  forecastLimit,
  headlineLimits,
  levelFor,
  recentDays,
  streakDays,
  topCounts,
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
  streak: {
    hue: "#ffb547",
    sprite: ["...a...", "..aa.a.", "..aaaa.", ".aabaa.", "aabbbaa", "abbbbba", ".abbba."],
  },
  "big-day": {
    hue: "#a98bff",
    sprite: ["aaaaaaa", "a.aaa.a", "a.aaa.a", ".aaaaa.", "..aaa..", "...a...", "..aaa.."],
  },
  combo: {
    hue: "#ffd25b",
    sprite: ["...aaa.", "..aaa..", ".aaa...", "aaaaaa.", "...aaa.", "..aa...", ".a....."],
  },
  marathon: {
    hue: "#5bd6ff",
    sprite: ["aaaaaaa", ".abbba.", "..aba..", "...a...", "..aba..", ".abbba.", "aaaaaaa"],
  },
  "night-owl": {
    hue: "#ff6fb1",
    sprite: ["a.....a", "aaaaaaa", "abaaaba", "aaaaaaa", "aa.a.aa", ".aaaaa.", "..a.a.."],
  },
  "crew-boss": {
    hue: "#3fd68b",
    sprite: ["a..a..a", "aa.a.aa", "aaaaaaa", "abaaaba", "aaaaaaa", ".aaaaa.", "......."],
  },
  "cache-wizard": {
    hue: "#8f7bff",
    sprite: ["....a..", "...aa..", "..aab..", "..aaa..", ".abaaa.", "aaaaaaa", "......."],
  },
  veteran: {
    hue: "#ff7a45",
    sprite: ["a.....a", ".a...a.", "..a.a..", ".aaaaa.", "aabbbaa", "aabbbaa", ".aaaaa."],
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

const TIERS: Record<RankTier, { readonly light: string; readonly dark: string }> = {
  bronze: { light: "#e0975a", dark: "#8a5228" },
  silver: { light: "#d5dce6", dark: "#7d8798" },
  gold: { light: "#ffd25b", dark: "#b8861f" },
  platinum: { light: "#b8f0e6", dark: "#4fa597" },
  diamond: { light: "#6fe3ff", dark: "#2a86c4" },
  ruby: { light: "#ff6b81", dark: "#a3243b" },
  emerald: { light: "#5cf0a0", dark: "#1f8a55" },
  mythic: { light: "#ff7fc0", dark: "#7c4dff" },
  legendary: { light: "#ffb547", dark: "#c2410c" },
  cosmic: { light: "#e9e4ff", dark: "#5b21b6" },
};

const DEFAULT_HOST = { hex: "#f5c84c", faceId: "smile", name: "VZN" } as const;

/** Your lead agent hosts the HUD from a slim strip: its face reacts to your day and it says the headline. */
function HostStrip({
  host,
  state,
  line,
  onNext,
}: {
  readonly host: Pick<VznAgent, "hex" | "faceId"> &
    Partial<Pick<VznAgent, "shapeId" | "accessoryId" | "portraitSpec">> & {
      readonly name: string;
    };
  readonly state: AgentState;
  readonly line: string;
  readonly onNext: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      className="group/host flex min-w-0 items-center gap-2.5 rounded-lg px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      onClick={onNext}
      aria-label={gt("Show another line")}
    >
      <AgentFace agent={host} animated size={26} state={state} />
      <span className="vzn-stat-label shrink-0">{host.name}</span>
      <span
        className="vzn-bubble relative min-w-0 rounded-lg border bg-card/60 px-2.5 py-1 text-xs leading-snug transition-colors group-hover/host:border-foreground/20"
        key={line}
      >
        {wordsOf(line).map((item) => (
          <span
            className="vzn-word"
            key={item.id}
            style={{ animationDelay: `${100 + item.index * 35}ms` }}
          >
            {item.word}{" "}
          </span>
        ))}
      </span>
    </button>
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

function LevelCard({ xp }: { readonly xp: number }) {
  const gt = useGT();
  const level = levelFor(xp);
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
          className={cn(
            "absolute top-[9px] font-bold font-mono text-white",
            level.level >= 1000 ? "text-3xs" : level.level >= 100 ? "text-2xs" : "text-base",
          )}
          style={{ textShadow: `0 1px 0 ${tier.dark}` }}
        >
          {level.level}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="vzn-stat-label" style={{ color: tier.light }}>
          {gt("Level {level} · {tier}", { level: level.level, tier: level.tier })}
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
          {gt("{tokens} XP to level {next}", {
            tokens: formatTokens(level.toNext),
            next: level.level + 1,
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

const SEEN_KEY = "vzn:badge-levels";

const PIPS = Array.from({ length: LEVELS_PER_TIER }, (_, pip) => pip);
const ROMAN = ["", "I", "II", "III", "IV"] as const;

function readSeen(): Record<string, number> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : null;
  } catch {
    return null;
  }
}

function useBadgeCopy() {
  const gt = useGT();
  const names: Record<BadgeId, string> = {
    streak: gt("On fire"),
    "big-day": gt("Big day"),
    combo: gt("Combo"),
    marathon: gt("Marathon"),
    "night-owl": gt("Night owl"),
    "crew-boss": gt("Crew boss"),
    "cache-wizard": gt("Cache wizard"),
    veteran: gt("Veteran"),
  };
  const goal = (id: BadgeId, target: number) => {
    switch (id) {
      case "streak":
        return gt("Chat {count} days in a row", { count: target });
      case "big-day":
        return gt("Use {tokens} tokens in one day", { tokens: formatTokens(target) });
      case "combo":
        return gt("Start {count} chats in one day", { count: target });
      case "marathon":
        return gt("Keep one chat going for {count} hours", { count: target });
      case "night-owl":
        return gt("Start {count} chats between midnight and 5 AM", { count: target });
      case "crew-boss":
        return gt("Hand {count} chats to an agent", { count: target });
      case "cache-wizard":
        return gt("Get {count}% of your tokens from cache", { count: target });
      case "veteran":
        return gt("Start {count} chats", { count: target });
    }
  };
  const amount = (id: BadgeId, value: number) =>
    id === "big-day"
      ? formatTokens(value)
      : id === "cache-wizard"
        ? `${value}%`
        : id === "marathon"
          ? `${value}h`
          : String(value);
  const tiers: Record<LevelTier, string> = {
    bronze: gt("Bronze"),
    silver: gt("Silver"),
    gold: gt("Gold"),
    diamond: gt("Diamond"),
    mythic: gt("Mythic"),
  };
  return { names, goal, tiers, amount };
}

/** Badges that levelled up since the last visit; the first visit marks everything seen. */
function useFreshBadges(shelf: ReadonlyArray<Badge>): ReadonlySet<BadgeId> {
  const [fresh] = useState(() => {
    const seen = readSeen();
    if (!seen) return new Set<BadgeId>();
    return new Set(
      shelf.filter((badge) => badge.level > (seen[badge.id] ?? 0)).map((badge) => badge.id),
    );
  });
  const levelsKey = JSON.stringify(
    Object.fromEntries(shelf.map((badge) => [badge.id, badge.level])),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers seen badge levels in localStorage, an external store
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, levelsKey);
    } catch {
      // Storage can be unavailable; level-ups then just never shimmer.
    }
  }, [levelsKey]);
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
  const levels = shelf.reduce((sum, badge) => sum + badge.level, 0);
  return (
    <Card
      label={gt("Badges")}
      aside={gt("{levels} / {total} levels", {
        levels,
        total: shelf.length * MAX_BADGE_LEVEL,
      })}
    >
      <div className="grid grid-cols-4 gap-1.5">
        {shelf.map((badge, index) => {
          const art = BADGE_ART[badge.id];
          const tier = badge.tier ? TIERS[badge.tier] : null;
          const isNew = fresh.has(badge.id);
          return (
            <Tooltip key={badge.id}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={copy.names[badge.id]}
                    className={cn(
                      "vzn-badge vzn-pop relative grid aspect-[4/3] place-items-center content-center gap-1 overflow-hidden rounded-lg border bg-background/60 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      !tier && "opacity-35 grayscale",
                      isNew && "vzn-badge-new",
                      badge.tier === "mythic" && "vzn-badge-mythic",
                    )}
                    style={
                      {
                        animationDelay: `${200 + index * 50}ms`,
                        "--badge-hue": art.hue,
                        borderColor: tier
                          ? `color-mix(in srgb, ${tier.light} 55%, transparent)`
                          : undefined,
                      } as CSSProperties
                    }
                  />
                }
              >
                <Pixels palette={{ a: art.hue, b: "#ffffff" }} size={18} sprite={art.sprite} />
                <span className="flex gap-0.5" aria-hidden>
                  {PIPS.map((pip) => (
                    <span
                      className={cn("size-1 rounded-xs", pip >= badge.step && "bg-foreground/12")}
                      key={pip}
                      style={pip < badge.step && tier ? { background: tier.light } : undefined}
                    />
                  ))}
                </span>
                {isNew ? (
                  <span className="absolute top-0.5 right-0.5 vzn-new-tag rounded-xs px-0.5 font-bold font-mono text-5xs leading-tight">
                    {badge.level === 1 ? <T>NEW</T> : <T>UP</T>}
                  </span>
                ) : null}
              </TooltipTrigger>
              <TooltipPopup>
                <div className="font-medium">
                  {copy.names[badge.id]}
                  {badge.tier ? (
                    <span style={{ color: tier?.light }}>
                      {" "}
                      · {copy.tiers[badge.tier]} {ROMAN[badge.step]} ·{" "}
                      {gt("level {level} of {max}", { level: badge.level, max: MAX_BADGE_LEVEL })}
                    </span>
                  ) : null}
                </div>
                <div className="text-muted-foreground">
                  {badge.next === null
                    ? gt("Maxed out. Legendary.")
                    : `${gt("Next:")} ${copy.goal(badge.id, badge.next)} · ${copy.amount(badge.id, badge.value)} / ${copy.amount(badge.id, badge.next)}`}
                </div>
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </Card>
  );
}

const XP_KEY = "vzn:xp-days";

function readXpDays(): Record<string, number> {
  try {
    const raw = localStorage.getItem(XP_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function useTokenDays(
  days: ReadonlyArray<{ day: string; tokens: number }>,
): Record<string, number> {
  const merged = mergeXpDays(readXpDays(), days);
  const mergedKey = JSON.stringify(merged);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps each day's tokens in localStorage so XP outlives the 30-day usage window
  useEffect(() => {
    try {
      localStorage.setItem(XP_KEY, mergedKey);
    } catch {
      // Without storage, XP only sees the last 30 days of tokens.
    }
  }, [mergedKey]);
  return merged;
}

/** The user's own numbers under the composer of a new chat, as a small game HUD. */
export function VznNewChatStats() {
  const gt = useGT();
  const locale = useLocale();
  const prefs = useVznPrefs();
  const data = useVznData();
  const copy = useBadgeCopy();
  const [now] = useState(() => Date.now());
  // A different line each visit; clicking the host shows the next one.
  const [hostSeed] = useState(() => Math.floor(Math.random() * 1000));
  const [hostClicks, setHostClicks] = useState(0);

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
  const tokensByDay = useTokenDays(data.usage?.days ?? []);
  const shelf = badges({
    chats: data.threads,
    bestStreak: Math.max(streak, bestStreak(active)),
    peakDayTokens: Math.max(0, ...(data.usage?.days ?? []).map((day) => day.tokens)),
    cacheSharePercent:
      totals && totals.tokens > 0 ? (totals.cacheReadTokens / totals.tokens) * 100 : 0,
  });
  const fresh = useFreshBadges(shelf);
  const xp = xpFor({
    tokensByDay,
    chats: data.threads,
    badgeLevels: shelf.reduce((sum, badge) => sum + badge.level, 0),
  }).total;
  if (!prefs.newChatStats) return null;

  const lead = leadAgent(data.agentList);
  const host = lead ? { ...lead, name: lead.label } : DEFAULT_HOST;
  const firstFresh = shelf.find((badge) => fresh.has(badge.id));
  const trend =
    weekAverage > 0 && todayTokens > 0
      ? Math.round(((todayTokens - weekAverage) / weekAverage) * 100)
      : null;

  const alerts: string[] = [];
  if (limit && limitLeft !== null && limitLeft <= 15) {
    alerts.push(
      gt("Careful, only {percent}% of your {limit} limit left.", {
        percent: limitLeft,
        limit: limit.label,
      }),
    );
  }
  if (firstFresh) {
    alerts.push(
      firstFresh.level === 1 || !firstFresh.tier
        ? gt("New badge unlocked: {badge}!", { badge: copy.names[firstFresh.id] })
        : gt("{badge} levelled up to {tier}!", {
            badge: copy.names[firstFresh.id],
            tier: `${copy.tiers[firstFresh.tier]} ${ROMAN[firstFresh.step]}`,
          }),
    );
  }

  const stats: string[] = [];
  if (todayActive && streak > 1) {
    stats.push(
      trend !== null && trend > 0
        ? gt("Day {streak} in a row! {tokens} today, {percent}% above your average.", {
            streak,
            tokens: formatTokens(todayTokens),
            percent: trend,
          })
        : gt("Day {streak} in a row! {tokens} so far today.", {
            streak,
            tokens: formatTokens(todayTokens),
          }),
    );
  } else if (streak > 0) {
    stats.push(gt("Your {streak}-day streak is on the line. One chat keeps it alive.", { streak }));
  } else {
    stats.push(gt("Fresh start. Send me something and I'll light the flame."));
  }
  const bestDay = days.reduce((top, day) => (day.tokens > top.tokens ? day : top), days[0]!);
  if (bestDay.tokens > 0) {
    stats.push(
      gt("Your best day lately was {day}, with {tokens} tokens.", {
        day: bestDay.date.toLocaleDateString(locale, { weekday: "long" }),
        tokens: formatTokens(bestDay.tokens),
      }),
    );
  }
  const busiestAgent = topCounts(data.threads, "agent", now - 7 * 86_400_000, 1)[0];
  if (busiestAgent) {
    stats.push(
      gt("{agent} picked up {count} chats this week. Busiest on the crew.", {
        agent: busiestAgent.name,
        count: busiestAgent.count,
      }),
    );
  }
  const closest = shelf
    .filter((badge) => badge.next !== null)
    .toSorted((a, b) => (a.next! - a.value) / a.next! - (b.next! - b.value) / b.next!)[0];
  if (closest && closest.next !== null) {
    stats.push(
      gt("Closest badge: {badge} needs {amount} more for the next level.", {
        badge: copy.names[closest.id],
        amount: copy.amount(closest.id, closest.next - closest.value),
      }),
    );
  }
  const rank = levelFor(xp);
  stats.push(
    gt("{tokens} XP until you become {next}.", {
      tokens: formatTokens(rank.toNextTitle),
      next: rank.nextTitle,
    }),
  );
  if (totals && totals.tokens > 0) {
    stats.push(
      gt("{percent}% of your tokens came from cache this month. Cheap and fast.", {
        percent: Math.round((totals.cacheReadTokens / totals.tokens) * 100),
      }),
    );
    stats.push(
      gt("30 days: {tokens} tokens over {sessions} sessions, about {cost}.", {
        tokens: formatTokens(totals.tokens),
        sessions: totals.sessions,
        cost: formatUsd(totals.costUsd, locale),
      }),
    );
  }

  const tips = [
    gt("Tip: type @ in the composer to pull in a file, / for commands, $ for skills."),
    gt("Tip: double-tap Right Option (Right Alt on Windows) to dictate anywhere."),
    gt("Tip: right-click the sidebar to add your own sections."),
    gt("Tip: ask any chat to build you a Mod and it joins your sidebar."),
    gt("Tip: Spaces keep an orchestrator and its threads out of your chat list."),
    gt("Tip: hand a task to an agent from the Agents page, then watch it on the Board."),
    gt("Tip: hover a badge to see what its next level needs."),
    gt(
      "Tip: XP comes from showing up, chats, streaks, crew hand-offs and badges. Tokens count a little.",
    ),
  ];
  const mixed = stats.flatMap((stat, index) => {
    const tip = tips[index];
    return tip ? [stat, tip] : [stat];
  });
  const lines = [...alerts, ...mixed, ...tips.slice(stats.length)];
  const lineAt = alerts.length > 0 ? hostClicks : hostSeed + hostClicks;
  const line = lines[lineAt % lines.length] ?? "";
  const state: AgentState =
    alerts.length > 0 && limitLeft !== null && limitLeft <= 15
      ? "blocked"
      : todayActive || alerts.length > 0
        ? "working"
        : "idle";

  return (
    <div className="@container grid gap-2 pb-4" data-vzn-new-chat-stats>
      <HostStrip
        host={host}
        line={line}
        state={state}
        onNext={() => setHostClicks((clicks) => clicks + 1)}
      />
      <div className="grid gap-2 @lg:grid-cols-2 @2xl:grid-cols-[1fr_1.35fr_1fr]">
        <StreakCard streak={streak} week={week} />
        <LevelCard xp={xp} />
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
