/** Holding Right Alt this long counts as push-to-talk rather than a tap. */
const HOLD_MS = 350;
/** The second tap of a double tap must start within this long of the first tap's release. */
const DOUBLE_TAP_GAP_MS = 400;

export type RightAltKeyEvent = "down" | "up" | "typed";

/**
 * - "toggle": a double tap; opens the popup, or sends when it is open.
 * - "hold-start": Right Alt has been held; open and listen while it stays down.
 * - "hold-end": released after a hold; send.
 */
export type RightAltGesture = "toggle" | "hold-start" | "hold-end";

/**
 * Turns Right Alt key-downs and key-ups into a double tap or a hold. A key typed while Right Alt
 * is down (AltGr characters, Alt shortcuts) cancels the gesture, so typing never opens the popup.
 */
export class RightAltGestureTracker {
  private downAt: number | null = null;
  private lastTapUpAt: number | null = null;
  private holding = false;
  private spoiled = false;

  /** Feeds a key event at `now`; the caller also calls `tick` while the key is down. */
  key(event: RightAltKeyEvent, now: number): RightAltGesture | null {
    if (event === "typed") {
      this.spoiled = true;
      this.lastTapUpAt = null;
      return null;
    }
    if (event === "down") {
      if (this.downAt !== null) return null;
      this.downAt = now;
      this.holding = false;
      this.spoiled = false;
      return null;
    }
    const downAt = this.downAt;
    this.downAt = null;
    if (downAt === null) return null;
    if (this.holding) {
      this.holding = false;
      this.lastTapUpAt = null;
      return this.spoiled ? null : "hold-end";
    }
    if (this.spoiled || now - downAt >= HOLD_MS) {
      this.lastTapUpAt = null;
      return null;
    }
    const previous = this.lastTapUpAt;
    if (previous !== null && downAt - previous <= DOUBLE_TAP_GAP_MS) {
      this.lastTapUpAt = null;
      return "toggle";
    }
    this.lastTapUpAt = now;
    return null;
  }

  /** Called while Right Alt is down; starts the hold once it has lasted long enough. */
  tick(now: number): RightAltGesture | null {
    if (this.downAt === null || this.holding || this.spoiled) return null;
    if (now - this.downAt < HOLD_MS) return null;
    this.holding = true;
    return "hold-start";
  }
}
