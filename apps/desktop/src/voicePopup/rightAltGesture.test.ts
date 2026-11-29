import { describe, expect, it } from "vite-plus/test";

import { RightAltGestureTracker } from "./rightAltGesture.ts";

describe("RightAltGestureTracker", () => {
  it("turns two quick taps into a toggle", () => {
    const tracker = new RightAltGestureTracker();
    expect(tracker.key("down", 0)).toBeNull();
    expect(tracker.key("up", 80)).toBeNull();
    expect(tracker.key("down", 250)).toBeNull();
    expect(tracker.key("up", 320)).toBe("toggle");
  });

  it("ignores two taps too far apart", () => {
    const tracker = new RightAltGestureTracker();
    tracker.key("down", 0);
    tracker.key("up", 80);
    tracker.key("down", 900);
    expect(tracker.key("up", 960)).toBeNull();
  });

  it("starts a hold after holding, and ends it on release", () => {
    const tracker = new RightAltGestureTracker();
    tracker.key("down", 0);
    expect(tracker.tick(200)).toBeNull();
    expect(tracker.tick(400)).toBe("hold-start");
    expect(tracker.tick(600)).toBeNull();
    expect(tracker.key("up", 3000)).toBe("hold-end");
  });

  it("never fires when a key is typed with Right Alt down", () => {
    const tracker = new RightAltGestureTracker();
    tracker.key("down", 0);
    tracker.key("typed", 50);
    expect(tracker.tick(500)).toBeNull();
    expect(tracker.key("up", 600)).toBeNull();
    tracker.key("down", 700);
    expect(tracker.key("up", 760)).toBeNull();
  });

  it("a third tap after a toggle starts a new double tap", () => {
    const tracker = new RightAltGestureTracker();
    tracker.key("down", 0);
    tracker.key("up", 50);
    tracker.key("down", 150);
    expect(tracker.key("up", 200)).toBe("toggle");
    tracker.key("down", 300);
    expect(tracker.key("up", 350)).toBeNull();
  });
});
