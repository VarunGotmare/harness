import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { playCrewMotif } from "../../crewMotifPlayer";
import { useNowMinute } from "../../hooks/useNowMinute";
import { getClientSettings } from "../../hooks/useSettings";
import { crewMotif } from "../../lib/crewMotifs";
import { prefersReducedMotion } from "../../lib/reducedMotion";
import { hasNotificationSound, playNotificationSound } from "../../threadNotifications";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AgentFace } from "./AgentFace";
import { agentState, type VznAgent } from "./agents";
import { agentMood } from "./moods";
import {
  EMPTY_SHIP_LEDGER,
  SHIP_STAGING,
  parseShipLedger,
  planShipMoment,
  shipEvents,
  type ShipEvent,
  type ShipLedger,
  type ShipScale,
} from "./shipMoments";

const LEDGER_KEY = "vzn:ship-moments";
/** VZN's one accent, in three shades, so the burst never turns into a rainbow. */
const LIME = ["#c6f432", "#a8e01c", "#e4ff7a"]; // --color-ship and two shades of it

interface ActiveMoment {
  readonly event: ShipEvent;
  readonly id: number;
}

let active: ActiveMoment | null = null;
let nextId = 0;
const listeners = new Set<() => void>();

function setActive(moment: ActiveMoment | null) {
  active = moment;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getActive = () => active;

/** The size of the ship moment an agent is celebrating right now, or null. */
function useShipMoment(agentName: string): ShipScale | null {
  const moment = useSyncExternalStore(subscribe, getActive, getActive);
  return moment?.event.agentName === agentName ? moment.event.scale : null;
}

/** Ships already handled this session, so a moment never replays even when storage fails. */
const sessionSeen = new Set<string>();
/** The last ledger this session wrote; it stands in for storage that can't be read. */
let sessionLedger: ShipLedger = EMPTY_SHIP_LEDGER;

function readLedger(): ShipLedger {
  let stored: ShipLedger | null = null;
  try {
    stored = parseShipLedger(localStorage.getItem(LEDGER_KEY));
  } catch {
    // Private windows can refuse storage; the session ledger below still holds.
  }
  const base = stored ?? sessionLedger;
  const missing = [...sessionSeen].filter((key) => !base.seen.includes(key));
  // Another window may have reset the day; never let the count drop below this session's.
  const count =
    base.day === sessionLedger.day ? Math.max(base.count, sessionLedger.count) : base.count;
  return missing.length === 0 && count === base.count
    ? base
    : { ...base, seen: [...base.seen, ...missing], count };
}

function writeLedger(ledger: ShipLedger) {
  sessionLedger = ledger;
  for (const key of ledger.seen) sessionSeen.add(key);
  try {
    localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    // Without storage the in-memory seen set and session ledger keep the cap for this session.
  }
}

function playShipSound(agent: VznAgent) {
  const settings = getClientSettings();
  if (!hasNotificationSound(settings.notificationMode)) return;
  if (settings.crewMotifsEnabled) {
    playCrewMotif(crewMotif(agent), "ship");
    return;
  }
  void playNotificationSound("completion", () =>
    hasNotificationSound(getClientSettings().notificationMode),
  );
}

// One lime burst out of the face. The library loads only here, and its canvas stops when done.
function burst(scale: ShipScale, from: Element | null) {
  if (prefersReducedMotion() || typeof window === "undefined") return;
  const box = from?.getBoundingClientRect();
  const origin = box
    ? {
        x: (box.left + box.width / 2) / window.innerWidth,
        y: (box.top + box.height / 2) / window.innerHeight,
      }
    : { x: 0.5, y: 0.2 };
  void import("canvas-confetti")
    .then(({ default: confetti }) =>
      confetti({
        particleCount: SHIP_STAGING[scale].particles,
        spread: scale === "big" ? 360 : 110,
        startVelocity: scale === "big" ? 40 : 28,
        gravity: 1.4,
        ticks: scale === "small" ? 90 : 140,
        scalar: 0.8,
        // Square pixels, to match the faces.
        shapes: ["square"],
        colors: LIME,
        origin,
        disableForReducedMotion: true,
      }),
    )
    .catch(() => undefined);
}

/** A small lime burst out of an element, such as a Done card whose pull request just merged. */
export function shipBurst(from: Element | null) {
  burst("small", from);
}

/** Plays one ship moment now: the mounted host shows it, and the sound plays once. */
function startShipMoment(event: ShipEvent, agent: VznAgent) {
  nextId += 1;
  setActive({ event, id: nextId });
  playShipSound(agent);
}

/**
 * Watches the crew's work land and plays one ship moment for each new merge or shipped task:
 * the agent's face big with its signature move, a lime burst and one short sound. Capped per day.
 */
export function ShipMomentHost({
  agents,
  threads,
}: {
  readonly agents: ReadonlyArray<VznAgent>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  // The React Compiler memoizes this on threads and agents (manual useMemo is linted out here).
  const events = shipEvents(threads, agents);
  const moment = useSyncExternalStore(subscribe, getActive, getActive);
  const stage = useRef<HTMLDivElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays sound and confetti, external systems, once per new ship
  useEffect(() => {
    // Thread updates rerun this; only a ship this session hasn't handled touches storage.
    if (events.every((event) => sessionSeen.has(event.key))) return;
    const ledger = readLedger();
    const plan = planShipMoment(events, ledger, Date.now());
    if (plan.ledger !== ledger) writeLedger(plan.ledger);
    for (const event of events) sessionSeen.add(event.key);
    if (plan.play === null || active !== null) return;
    const agent = agents.find((candidate) => candidate.name === plan.play?.agentName);
    if (agent) startShipMoment(plan.play, agent);
  }, [events, agents]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fires the confetti once the stage is laid out, then times the moment out
  useEffect(() => {
    if (moment === null) return;
    burst(moment.event.scale, stage.current?.querySelector(".vzn-face") ?? null);
    const timer = setTimeout(() => {
      if (active?.id === moment.id) setActive(null);
    }, SHIP_STAGING[moment.event.scale].durationMs);
    return () => clearTimeout(timer);
  }, [moment]);

  const agent = moment
    ? agents.find((candidate) => candidate.name === moment.event.agentName)
    : null;
  if (!moment || !agent) return null;
  return <ShipStage ref={stage} agent={agent} event={moment.event} />;
}

function ShipStage({
  agent,
  event,
  ref,
}: {
  readonly agent: VznAgent;
  readonly event: ShipEvent;
  readonly ref: React.Ref<HTMLDivElement>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const staging = SHIP_STAGING[event.scale];
  const title =
    event.pullRequestNumber === null
      ? gt("{name} shipped it", { name: agent.label })
      : gt("{name} merged #{number}", { name: agent.label, number: event.pullRequestNumber });
  const open = () => {
    setActive(null);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(event.environmentId, event.threadId)),
    });
  };
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4"
      data-scale={event.scale}
    >
      <button
        type="button"
        onClick={open}
        className="pointer-events-auto flex cursor-pointer items-center gap-3 rounded-2xl border border-ship/40 bg-popover/95 px-4 py-3 text-left shadow-lg backdrop-blur"
      >
        <AgentFace agent={agent} mood="smug" celebrate={event.scale} size={staging.faceSize} />
        <span className="grid gap-0.5">
          <span className="font-medium text-sm">{title}</span>
          {event.lines !== null ? (
            <span className="text-muted-foreground text-xs">
              {gt("{lines} lines landed", { lines: event.lines })}
            </span>
          ) : null}
        </span>
      </button>
    </div>
  );
}

/**
 * An agent's face wearing its real mood, read from its threads (newest first), and playing
 * its ship moment when one fires. The mood is re-read once a minute, so smug wears off and
 * a long quiet turns to sleep without a reload.
 */
export function LiveAgentFace({
  agent,
  own,
  size,
  animated = true,
  className,
}: {
  readonly agent: VznAgent;
  readonly own: ReadonlyArray<EnvironmentThreadShell>;
  readonly size: number;
  readonly animated?: boolean;
  readonly className?: string;
}) {
  const minute = useNowMinute();
  const state = agentState(own);
  // The minute clock is UTC ISO to the minute; it is the "now" the mood is read at.
  const mood = agentMood(own, Date.parse(`${minute}:00.000Z`), state);
  const celebrate = useShipMoment(agent.name);
  return (
    <AgentFace
      agent={agent}
      state={state}
      mood={mood}
      celebrate={celebrate}
      size={size}
      animated={animated}
      {...(className ? { className } : {})}
    />
  );
}

/** A plain agent face that still joins in when that agent's ship moment fires, as in a thread. */
export function ShipAwareFace({
  agent,
  size,
}: {
  readonly agent: VznAgent;
  readonly size: number;
}) {
  const celebrate = useShipMoment(agent.name);
  return <AgentFace agent={agent} celebrate={celebrate} size={size} />;
}
