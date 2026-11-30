import type { DesktopTrayStatus } from "@t3tools/contracts";

/** What the menu-bar pet is doing, from the crew's live state. */
export type TrayMode = "needs-you" | "working" | "blocked" | "idle" | "asleep";

/** With nothing to do for this long, the pet falls asleep and its timer stops. */
export const TRAY_SLEEP_AFTER_MS = 3 * 60_000;
export const TRAY_IDLE_BLINK_EVERY_MS = 4_200;
export const TRAY_BLINK_MS = 160;
export const TRAY_NEEDS_YOU_FRAME_MS = 420;
/** One agent bobs at this pace; more agents bob faster, down to the cap. */
export const TRAY_WORKING_SLOWEST_MS = 360;
export const TRAY_WORKING_FASTEST_MS = 110;

export const EMPTY_TRAY_STATUS: DesktopTrayStatus = {
  working: 0,
  needsYou: 0,
  blocked: 0,
  needsYouThreads: [],
};

export function trayMode(status: DesktopTrayStatus, idleSinceMs: number, nowMs: number): TrayMode {
  if (status.needsYou > 0) return "needs-you";
  if (status.working > 0) return "working";
  if (status.blocked > 0) return "blocked";
  return nowMs - idleSinceMs >= TRAY_SLEEP_AFTER_MS ? "asleep" : "idle";
}

/** RunCat style: the more agents work, the faster the bob, capped so it never strobes. */
export function workingFrameMs(working: number): number {
  const agents = Math.max(1, Math.floor(working));
  return Math.max(
    TRAY_WORKING_FASTEST_MS,
    Math.round((TRAY_WORKING_SLOWEST_MS * 2) / (agents + 1)),
  );
}

export type TraySpriteSet = "idle" | "blink" | "sleep" | "blocked" | "working" | "needsYou";

export interface TrayTick {
  readonly set: TraySpriteSet;
  /** Which frame of an animated set. */
  readonly index: number;
  /** When to show the next tick, or null when the picture holds still and no timer runs. */
  readonly delayMs: number | null;
}

/**
 * The frame to show on tick `tick` of a mode, and when the next tick is due.
 * `frames` is the length of the working and needs-you animations.
 */
export function trayTick(
  mode: TrayMode,
  tick: number,
  options: {
    readonly working: number;
    readonly workingFrames: number;
    readonly needsYouFrames: number;
  },
): TrayTick {
  switch (mode) {
    case "working": {
      const count = Math.max(1, options.workingFrames);
      // One frame (reduced motion) holds still, so no timer runs.
      const delayMs = count > 1 ? workingFrameMs(options.working) : null;
      return { set: "working", index: tick % count, delayMs };
    }
    case "needs-you": {
      const count = Math.max(1, options.needsYouFrames);
      const delayMs = count > 1 ? TRAY_NEEDS_YOU_FRAME_MS : null;
      return { set: "needsYou", index: tick % count, delayMs };
    }
    case "blocked":
      return { set: "blocked", index: 0, delayMs: null };
    case "asleep":
      return { set: "sleep", index: 0, delayMs: null };
    case "idle":
      // Mostly open eyes with a short blink; the timer keeps running only until the pet sleeps.
      return tick % 2 === 0
        ? { set: "idle", index: 0, delayMs: TRAY_IDLE_BLINK_EVERY_MS }
        : { set: "blink", index: 0, delayMs: TRAY_BLINK_MS };
  }
}

/** Keeps only sane counts and at most five threads, newest first as sent. */
export function normalizeTrayStatus(status: DesktopTrayStatus): DesktopTrayStatus {
  const count = (value: number) =>
    Number.isFinite(value) ? Math.max(0, Math.min(9_999, Math.floor(value))) : 0;
  return {
    working: count(status.working),
    needsYou: count(status.needsYou),
    blocked: count(status.blocked),
    needsYouThreads: status.needsYouThreads.slice(0, 5),
  };
}

// Control characters, and bidi embeddings, overrides and isolates (U+202A–202E, U+2066–2069)
// plus the LRM/RLM marks, which could make a thread title read backwards or spoof the menu.
const UNSAFE_LABEL_CHARACTERS = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** Menu labels drop unsafe characters and truncate long thread titles so the menu stays narrow. */
export function trayThreadLabel(title: string): string {
  const clean = title.replace(UNSAFE_LABEL_CHARACTERS, " ").replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 47)}…` : clean;
}

/** The largest tray frame accepted, in pixels per side. Anything bigger falls back to the logo. */
export const MAX_TRAY_FRAME_PX = 64;

export function trayFrameSizeOk(size: {
  readonly width: number;
  readonly height: number;
}): boolean {
  return (
    size.width > 0 &&
    size.height > 0 &&
    size.width <= MAX_TRAY_FRAME_PX &&
    size.height <= MAX_TRAY_FRAME_PX
  );
}
