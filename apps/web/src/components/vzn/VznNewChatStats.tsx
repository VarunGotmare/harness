import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useVznData, type VznLimitWindow } from "./mods/useVznData";
import {
  activeDaySet,
  forecastLimit,
  headlineLimits,
  recentDays,
  streakDays,
  topCounts,
} from "./newChatStats";
import { useVznPrefs } from "./vznPrefs";

const MIX = [
  { key: "inputTokens", color: "var(--info)" },
  { key: "cacheReadTokens", color: "var(--success)" },
  { key: "cacheWriteTokens", color: "var(--warning)" },
  { key: "outputTokens", color: "var(--primary)" },
] as const;

function Card({
  title,
  aside,
  children,
  className,
}: {
  readonly title: string;
  readonly aside?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card/60 p-3", className)}>
      <header className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="truncate text-muted-foreground text-xs">{title}</h3>
        {aside ? <span className="truncate text-muted-foreground text-xs">{aside}</span> : null}
      </header>
      {children}
    </section>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string | undefined }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card/60 px-3 py-2">
      <div className="truncate text-muted-foreground text-xs">{label}</div>
      <div className="mt-0.5 truncate font-semibold text-lg tabular-nums leading-tight">
        {value}
      </div>
      {note ? <div className="truncate text-muted-foreground text-xs">{note}</div> : null}
    </div>
  );
}

/** A vertical tube filled to `percent`, with a tick where the current pace lands at reset. */
function Tube({ percent, projected }: { percent: number; projected: number | null }) {
  const fill = Math.max(0, Math.min(100, percent));
  const tone = fill >= 85 ? "var(--destructive)" : fill >= 60 ? "var(--warning)" : "var(--success)";
  const tick = projected === null ? null : Math.max(0, Math.min(100, projected));
  return (
    <div className="relative h-24 w-7 shrink-0 overflow-hidden rounded-full border bg-background">
      <div
        className="absolute inset-x-0 bottom-0 rounded-b-full"
        style={{ height: `${fill}%`, background: tone, opacity: 0.85 }}
      />
      <div className="absolute inset-x-1 top-1 h-6 rounded-full bg-foreground/10" />
      {tick !== null ? (
        <div
          className="absolute inset-x-0 h-px bg-foreground"
          style={{ bottom: `${tick}%` }}
          aria-hidden
        />
      ) : null}
    </div>
  );
}

function timeLabel(date: Date, locale: string) {
  return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

function LimitCard({ window, now }: { window: VznLimitWindow; now: number }) {
  const gt = useGT();
  const locale = useLocale();
  const forecast = forecastLimit(window, now);
  const pace =
    forecast.runsOutAt !== null
      ? gt("At this pace you run out at {time}", { time: timeLabel(forecast.runsOutAt, locale) })
      : forecast.projectedPercent !== null
        ? gt("At this pace you end at {percent}%", { percent: forecast.projectedPercent })
        : gt("Not enough use yet to forecast");
  return (
    <Card
      title={window.label}
      aside={
        forecast.resetsAt
          ? gt("resets {time}", { time: timeLabel(forecast.resetsAt, locale) })
          : undefined
      }
    >
      <div className="flex items-end gap-3">
        <Tube percent={forecast.usedPercent} projected={forecast.projectedPercent} />
        <div className="min-w-0">
          <div className="font-semibold text-2xl tabular-nums">
            {Math.round(100 - forecast.usedPercent)}%
          </div>
          <div className="text-muted-foreground text-xs">
            <T>left</T>
          </div>
          <div
            className={cn(
              "mt-2 text-xs",
              forecast.runsOutAt !== null ? "text-warning" : "text-muted-foreground",
            )}
          >
            {pace}
          </div>
        </div>
      </div>
    </Card>
  );
}

/** The user's own numbers under the composer of a new chat. */
export function VznNewChatStats() {
  const gt = useGT();
  const locale = useLocale();
  const prefs = useVznPrefs();
  const data = useVznData();
  const [now] = useState(() => Date.now());
  if (!prefs.newChatStats) return null;

  const today = new Date(now);
  const days = recentDays(data.usage, today, 14);
  const todayTokens = days.at(-1)?.tokens ?? 0;
  const weekAverage = days.slice(-8, -1).reduce((sum, day) => sum + day.tokens, 0) / 7;
  const weekAgo = now - 7 * 24 * 3_600_000;
  const chatsThisWeek = data.threads.filter((chat) => Date.parse(chat.createdAt) >= weekAgo).length;
  const streak = streakDays(activeDaySet(data.usage, data.threads), today);
  const { session, weekly } = headlineLimits(data.limits);
  const totals = data.usage?.totals;
  const mixTotal = totals ? MIX.reduce((sum, part) => sum + totals[part.key], 0) : 0;
  const peak = Math.max(1, ...days.map((day) => day.tokens));
  const topAgents = topCounts(data.threads, "agent", weekAgo);
  const topProjects = topCounts(data.threads, "project", weekAgo);
  const models = (data.usage?.models ?? []).slice(0, 3);

  const mixLabels = {
    inputTokens: gt("Input"),
    cacheReadTokens: gt("Cache read"),
    cacheWriteTokens: gt("Cache write"),
    outputTokens: gt("Output"),
  };
  const trend =
    weekAverage > 0
      ? gt("{percent}% vs daily avg", {
          percent: `${todayTokens >= weekAverage ? "+" : ""}${Math.round(((todayTokens - weekAverage) / weekAverage) * 100)}`,
        })
      : undefined;

  return (
    <div className="@container grid gap-2 pb-4" data-vzn-new-chat-stats>
      <div className="grid grid-cols-2 gap-2 @xl:grid-cols-4">
        <Tile label={gt("Tokens today")} value={formatTokens(todayTokens)} note={trend} />
        <Tile
          label={gt("Chats this week")}
          value={String(chatsThisWeek)}
          note={gt("{count} all time", { count: data.threads.length })}
        />
        <Tile
          label={gt("Streak")}
          value={streak === 1 ? gt("1 day") : gt("{count} days", { count: streak })}
          note={streak > 0 ? gt("Keep it going") : gt("Start one today")}
        />
        <Tile
          label={gt("Last 30 days")}
          value={formatTokens(totals?.tokens ?? 0)}
          note={
            totals
              ? gt("{cost} · {sessions} sessions", {
                  cost: formatUsd(totals.costUsd, locale),
                  sessions: totals.sessions,
                })
              : undefined
          }
        />
      </div>

      <div className="grid gap-2 @lg:grid-cols-3">
        {session ? (
          <LimitCard window={session} now={now} />
        ) : (
          <Card title={gt("Plan limits")}>
            <p className="text-muted-foreground text-xs">
              <T>Your 5-hour and weekly limits show here once Claude reports them.</T>
            </p>
          </Card>
        )}

        <Card title={gt("Token mix, 30 days")}>
          {totals && mixTotal > 0 ? (
            <>
              <div className="flex h-4 overflow-hidden rounded-full border bg-background">
                {MIX.map((part) => (
                  <div
                    key={part.key}
                    style={{
                      width: `${(totals[part.key] / mixTotal) * 100}%`,
                      background: part.color,
                    }}
                  />
                ))}
              </div>
              <ul className="mt-2 grid gap-0.5 text-xs">
                {MIX.map((part) => (
                  <li key={part.key} className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: part.color }} />
                    <span className="flex-1 text-muted-foreground">{mixLabels[part.key]}</span>
                    <span className="tabular-nums">{formatTokens(totals[part.key])}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-muted-foreground text-xs">
              {data.usagePending ? gt("Reading your usage…") : gt("No usage in the last 30 days.")}
            </p>
          )}
        </Card>

        <Card
          title={gt("Models")}
          aside={
            weekly
              ? gt("Week {percent}% used", { percent: Math.round(weekly.usedPercent) })
              : undefined
          }
        >
          {models.length > 0 ? (
            <ul className="grid gap-1.5">
              {models.map((model) => (
                <li key={model.model} className="text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="truncate">{model.model}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {Math.round(model.share * 100)}%
                    </span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-background">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(2, model.share * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-xs">
              <T>Models you use show here.</T>
            </p>
          )}
        </Card>
      </div>

      <div className="grid gap-2 @lg:grid-cols-3">
        <Card
          title={gt("Last 14 days")}
          aside={
            <Link to="/usage" className="hover:text-foreground">
              {gt("Usage")}
            </Link>
          }
          className="sm:col-span-2"
        >
          <div className="flex h-14 items-end gap-1" role="img" aria-label={gt("Tokens per day")}>
            {days.map((day, index) => (
              <div
                key={day.day}
                className={cn(
                  "flex-1 rounded-sm",
                  index === days.length - 1 ? "bg-primary" : "bg-primary/45",
                )}
                style={{
                  height: `${Math.max(day.tokens > 0 ? 6 : 2, (day.tokens / peak) * 100)}%`,
                }}
              />
            ))}
          </div>
        </Card>
        <Card title={gt("Most active this week")}>
          {topAgents.length + topProjects.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              <T>Your busiest agents and projects show here.</T>
            </p>
          ) : (
            <ul className="grid gap-0.5 text-xs">
              {[
                ...topAgents.map((item) => ({ ...item, kind: gt("agent") })),
                ...topProjects.map((item) => ({ ...item, kind: gt("project") })),
              ]
                .slice(0, 4)
                .map((item) => (
                  <li key={`${item.kind}:${item.name}`} className="flex gap-2">
                    <span className="flex-1 truncate">{item.name}</span>
                    <span className="text-muted-foreground">{item.kind}</span>
                    <span className="tabular-nums">{item.count}</span>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
