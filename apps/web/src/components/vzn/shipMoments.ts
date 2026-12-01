import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

import { agentForThread, type VznAgent } from "./agents";
import { handoffStage } from "./handoffs";

/** How big the celebration is, from the size of the change. */
export type ShipScale = "small" | "medium" | "big";

/** One piece of an agent's work landing: a merged pull request or a task marked done. */
export interface ShipEvent {
  /** Stable across reloads, so the same merge never celebrates twice. */
  readonly key: string;
  readonly agentName: string;
  readonly environmentId: EnvironmentThreadShell["environmentId"];
  readonly threadId: EnvironmentThreadShell["id"];
  /** When it landed, in ms. */
  readonly at: number;
  /** Lines added plus removed, when the pull request says. */
  readonly lines: number | null;
  readonly pullRequestNumber: number | null;
  readonly scale: ShipScale;
}

/** Only work that landed this recently celebrates, so opening the app never replays old merges. */
export const SHIP_FRESH_MS = 15 * 60_000;
/** Full celebrations a day; past that a ship only leaves the agent smug. */
export const SHIP_DAILY_CAP = 3;
/** Seen keys kept, newest last; plenty for a day of merges. */
const MAX_SEEN = 200;

const SMALL_LINES = 40;
const BIG_LINES = 400;

/** A small fix winks, a normal change plays the move, a big one goes all out. */
export function shipScale(lines: number | null, hasPullRequest: boolean): ShipScale {
  if (lines === null) return hasPullRequest ? "medium" : "small";
  if (lines < SMALL_LINES) return "small";
  return lines >= BIG_LINES ? "big" : "medium";
}

const parseMs = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** Every shipped agent task: a merged pull request, else a task you marked done. */
export function shipEvents(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
): ReadonlyArray<ShipEvent> {
  const events: ShipEvent[] = [];
  for (const thread of threads) {
    if (thread.deletedAt !== null) continue;
    const agent = agentForThread(thread, agents);
    if (!agent) continue;
    const base = `${thread.environmentId}:${thread.id}`;
    const merged = visibleThreadPullRequests(thread.pullRequests).filter(
      (link) => link.snapshot?.state === "merged",
    );
    for (const link of merged) {
      const snapshot = link.snapshot!;
      const at =
        parseMs(snapshot.mergedAt) ?? parseMs(snapshot.updatedAt) ?? parseMs(link.linkedAt);
      if (at === null) continue;
      const lines =
        snapshot.additions === undefined && snapshot.deletions === undefined
          ? null
          : (snapshot.additions ?? 0) + (snapshot.deletions ?? 0);
      events.push({
        key: `${base}:pr:${link.repository}#${link.number}`,
        agentName: agent.name,
        environmentId: thread.environmentId,
        threadId: thread.id,
        at,
        lines,
        pullRequestNumber: link.number,
        scale: shipScale(lines, true),
      });
    }
    // A task with no pull request ships when you resolve it; a closed, unmerged one never does.
    if (visibleThreadPullRequests(thread.pullRequests).length > 0) continue;
    if (handoffStage(thread).stage !== "shipped") continue;
    const at = parseMs(thread.updatedAt);
    if (at === null) continue;
    events.push({
      key: `${base}:done`,
      agentName: agent.name,
      environmentId: thread.environmentId,
      threadId: thread.id,
      at,
      lines: null,
      pullRequestNumber: null,
      scale: shipScale(null, false),
    });
  }
  return events;
}

/** What the ship moments remember between visits: what already landed, and today's count. */
export interface ShipLedger {
  readonly seen: ReadonlyArray<string>;
  /** The local day the count is for, as YYYY-MM-DD. */
  readonly day: string;
  readonly count: number;
}

export const EMPTY_SHIP_LEDGER: ShipLedger = { seen: [], day: "", count: 0 };

export function localDay(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const SCALE_RANK: Record<ShipScale, number> = { small: 0, medium: 1, big: 2 };

/**
 * Picks the one celebration to play for the ships not seen before, and the ledger after it.
 * Every new ship is marked seen whether it plays or not, so a capped or stale one never queues up.
 */
export function planShipMoment(
  events: ReadonlyArray<ShipEvent>,
  ledger: ShipLedger,
  nowMs: number,
  cap = SHIP_DAILY_CAP,
): { readonly play: ShipEvent | null; readonly ledger: ShipLedger } {
  const seen = new Set(ledger.seen);
  const fresh = events.filter((event) => !seen.has(event.key));
  if (fresh.length === 0) return { play: null, ledger };
  const today = localDay(nowMs);
  const count = ledger.day === today ? ledger.count : 0;
  const candidates = fresh.filter(
    (event) => event.at <= nowMs + 60_000 && nowMs - event.at <= SHIP_FRESH_MS,
  );
  // Several at once (a stack merging) make one moment, the biggest change's.
  const play =
    count >= cap
      ? null
      : (candidates.toSorted(
          (a, b) => SCALE_RANK[b.scale] - SCALE_RANK[a.scale] || b.at - a.at,
        )[0] ?? null);
  const nextSeen = [...ledger.seen, ...fresh.map((event) => event.key)].slice(-MAX_SEEN);
  return {
    play,
    ledger: { seen: nextSeen, day: today, count: play ? count + 1 : count },
  };
}

export function parseShipLedger(raw: string | null): ShipLedger {
  if (!raw) return EMPTY_SHIP_LEDGER;
  try {
    const value = JSON.parse(raw) as Partial<ShipLedger>;
    return {
      seen: Array.isArray(value.seen)
        ? value.seen.filter((key): key is string => typeof key === "string")
        : [],
      day: typeof value.day === "string" ? value.day : "",
      count: typeof value.count === "number" && Number.isFinite(value.count) ? value.count : 0,
    };
  } catch {
    return EMPTY_SHIP_LEDGER;
  }
}

/** How long the big face stays up, and how much confetti, for each scale. */
export const SHIP_STAGING: Record<
  ShipScale,
  { readonly faceSize: number; readonly particles: number; readonly durationMs: number }
> = {
  small: { faceSize: 48, particles: 28, durationMs: 2_200 },
  medium: { faceSize: 72, particles: 70, durationMs: 3_000 },
  big: { faceSize: 96, particles: 150, durationMs: 3_800 },
};
