import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_TRAY_STATUS,
  TRAY_BLINK_MS,
  TRAY_IDLE_BLINK_EVERY_MS,
  TRAY_NEEDS_YOU_FRAME_MS,
  TRAY_SLEEP_AFTER_MS,
  TRAY_WORKING_FASTEST_MS,
  TRAY_WORKING_SLOWEST_MS,
  MAX_TRAY_FRAME_PX,
  normalizeTrayStatus,
  trayFrameSizeOk,
  trayMode,
  trayThreadLabel,
  trayTick,
  workingFrameMs,
} from "./TrayPetLogic.ts";

const frames = { working: 1, workingFrames: 4, needsYouFrames: 2 };

describe("trayMode", () => {
  it("puts needs-you first, then working, then blocked", () => {
    const all = { ...EMPTY_TRAY_STATUS, working: 2, needsYou: 1, blocked: 1 };
    expect(trayMode(all, 0, 0)).toBe("needs-you");
    expect(trayMode({ ...all, needsYou: 0 }, 0, 0)).toBe("working");
    expect(trayMode({ ...all, needsYou: 0, working: 0 }, 0, 0)).toBe("blocked");
  });

  it("idles, then falls asleep after a few quiet minutes", () => {
    expect(trayMode(EMPTY_TRAY_STATUS, 1_000, 1_000 + TRAY_SLEEP_AFTER_MS - 1)).toBe("idle");
    expect(trayMode(EMPTY_TRAY_STATUS, 1_000, 1_000 + TRAY_SLEEP_AFTER_MS)).toBe("asleep");
  });
});

describe("workingFrameMs", () => {
  it("bobs faster as more agents work, capped", () => {
    expect(workingFrameMs(1)).toBe(TRAY_WORKING_SLOWEST_MS);
    expect(workingFrameMs(2)).toBeLessThan(workingFrameMs(1));
    expect(workingFrameMs(3)).toBeLessThan(workingFrameMs(2));
    expect(workingFrameMs(50)).toBe(TRAY_WORKING_FASTEST_MS);
    expect(workingFrameMs(0)).toBe(TRAY_WORKING_SLOWEST_MS);
  });
});

describe("trayTick", () => {
  it("cycles the working bob at the crew's pace", () => {
    expect(trayTick("working", 5, { ...frames, working: 3 })).toEqual({
      set: "working",
      index: 1,
      delayMs: workingFrameMs(3),
    });
  });

  it("waves when something needs you", () => {
    expect(trayTick("needs-you", 3, frames)).toEqual({
      set: "needsYou",
      index: 1,
      delayMs: TRAY_NEEDS_YOU_FRAME_MS,
    });
  });

  it("blinks slowly when idle", () => {
    expect(trayTick("idle", 0, frames)).toEqual({
      set: "idle",
      index: 0,
      delayMs: TRAY_IDLE_BLINK_EVERY_MS,
    });
    expect(trayTick("idle", 1, frames)).toEqual({ set: "blink", index: 0, delayMs: TRAY_BLINK_MS });
  });

  it("holds still with one frame each, as reduced motion sends", () => {
    const still = { working: 3, workingFrames: 1, needsYouFrames: 1 };
    expect(trayTick("working", 5, still)).toEqual({ set: "working", index: 0, delayMs: null });
    expect(trayTick("needs-you", 3, still)).toEqual({ set: "needsYou", index: 0, delayMs: null });
  });

  it("stops the timer when blocked or asleep", () => {
    expect(trayTick("blocked", 7, frames).delayMs).toBeNull();
    expect(trayTick("asleep", 7, frames)).toEqual({ set: "sleep", index: 0, delayMs: null });
  });
});

describe("normalizeTrayStatus", () => {
  it("clamps counts and keeps five threads", () => {
    const thread = { environmentId: "e", threadId: "t", title: "x" };
    const status = normalizeTrayStatus({
      working: -2,
      needsYou: 2.7,
      blocked: Number.NaN,
      needsYouThreads: Array.from({ length: 8 }, () => thread),
    });
    expect(status).toMatchObject({ working: 0, needsYou: 2, blocked: 0 });
    expect(status.needsYouThreads).toHaveLength(5);
  });
});

describe("trayThreadLabel", () => {
  it("shortens long titles", () => {
    expect(trayThreadLabel("  short\n title ")).toBe("short title");
    expect(trayThreadLabel("x".repeat(80))).toHaveLength(48);
  });

  it("strips control and bidi characters", () => {
    expect(trayThreadLabel("fix\u0000\u0007 the\u001b[31m bug\u007f")).toBe("fix the [31m bug");
    expect(trayThreadLabel("invoice\u202Egpj.exe")).toBe("invoice gpj.exe");
    expect(trayThreadLabel("\u2066a\u2067b\u2068c\u2069 \u202Ad\u202Be\u202Cf\u202D")).toBe(
      "a b c d e f",
    );
    expect(trayThreadLabel("\u200Fleft\u200E")).toBe("left");
    expect(trayThreadLabel("café 🚀 ok")).toBe("café 🚀 ok");
  });
});

describe("trayFrameSizeOk", () => {
  it("rejects empty and oversized frames", () => {
    expect(trayFrameSizeOk({ width: 18, height: 18 })).toBe(true);
    expect(trayFrameSizeOk({ width: MAX_TRAY_FRAME_PX, height: MAX_TRAY_FRAME_PX })).toBe(true);
    expect(trayFrameSizeOk({ width: 0, height: 0 })).toBe(false);
    expect(trayFrameSizeOk({ width: 18, height: 0 })).toBe(false);
    expect(trayFrameSizeOk({ width: MAX_TRAY_FRAME_PX + 1, height: 18 })).toBe(false);
    expect(trayFrameSizeOk({ width: 18, height: 4096 })).toBe(false);
  });
});
