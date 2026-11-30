import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { agentForThread, leadAgent, type VznAgent } from "./components/vzn/agents";
import {
  MOTIF_VIBRATION,
  NEUTRAL_MOTIF,
  crewMotif,
  playMotif,
  type CrewMotif,
  type MotifEvent,
} from "./lib/crewMotifs";
import { runningNotificationAudioContext } from "./threadNotifications";

/** At most this many cues sound at once; more would turn a chord into noise. */
const MAX_OVERLAPPING_CUES = 3;

let roster: ReadonlyArray<VznAgent> = [];
const sounding: number[] = [];

/** The crew the motifs are drawn from, kept current by the crew presence coordinator. */
export function setCrewMotifRoster(agents: ReadonlyArray<VznAgent>): void {
  roster = agents;
}

/** A thread's agent's motif; threads without one use the lead's, or a neutral motif. */
export function motifForThread(
  thread: Pick<EnvironmentThreadShell, "title" | "source">,
): CrewMotif {
  const agent = agentForThread(thread, roster) ?? leadAgent(roster);
  return agent ? crewMotif(agent) : NEUTRAL_MOTIF;
}

function vibrate(event: MotifEvent): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  // Only phones and tablets; a laptop with a vibrate API has nothing to shake.
  if (!window.matchMedia?.("(pointer: coarse)").matches) return;
  try {
    navigator.vibrate([...MOTIF_VIBRATION[event]]);
  } catch {
    // Some browsers refuse vibration without a recent gesture.
  }
}

/** Plays one cue on the shared notification audio context, and a short buzz on phones. */
export function playCrewMotif(motif: CrewMotif, event: MotifEvent): void {
  vibrate(event);
  const context = runningNotificationAudioContext();
  if (!context) return;
  const now = context.currentTime;
  while (sounding.length > 0 && sounding[0]! <= now) sounding.shift();
  if (sounding.length >= MAX_OVERLAPPING_CUES) return;
  try {
    sounding.push(playMotif(context, motif, event));
    sounding.sort((a, b) => a - b);
  } catch {
    // A context that closed underneath us simply stays quiet.
  }
}
