import { describe, expect, it } from "vite-plus/test";

import { dayKey, forecastLimit, headlineLimits, streakDays, topCounts } from "./newChatStats";

describe("streakDays", () => {
  const now = new Date(2026, 10, 27, 15);
  const day = (offset: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() - offset);
    return dayKey(date);
  };

  it("counts days in a row ending today", () => {
    expect(streakDays(new Set([day(0), day(1), day(2), day(4)]), now)).toBe(3);
  });

  it("keeps yesterday's streak before today's first chat", () => {
    expect(streakDays(new Set([day(1), day(2)]), now)).toBe(2);
  });

  it("is zero after a missed day", () => {
    expect(streakDays(new Set([day(2)]), now)).toBe(0);
  });
});

describe("forecastLimit", () => {
  const resetsAt = new Date("2026-11-27T20:00:00Z");
  const window = {
    label: "5-hour",
    kind: "session" as const,
    usedPercent: 60,
    resetsAt: resetsAt.toISOString(),
    windowMinutes: 300,
  };

  it("finds when the pace runs out before the reset", () => {
    // Two hours in at 60% is 30% an hour, so 100% lands 3h20m after the 15:00 start.
    const now = Date.parse("2026-11-27T17:00:00Z");
    const forecast = forecastLimit(window, now);
    expect(forecast.projectedPercent).toBe(150);
    expect(forecast.runsOutAt?.toISOString()).toBe("2026-11-27T18:20:00.000Z");
  });

  it("projects the end-of-window share when the pace lasts", () => {
    const now = Date.parse("2026-11-27T19:00:00Z");
    const forecast = forecastLimit({ ...window, usedPercent: 40 }, now);
    expect(forecast.projectedPercent).toBe(50);
    expect(forecast.runsOutAt).toBeNull();
  });

  it("does not forecast without a window length", () => {
    const { windowMinutes: _omit, ...rest } = window;
    expect(forecastLimit({ ...rest, windowMinutes: null }, 0).projectedPercent).toBeNull();
  });
});

describe("headlineLimits and topCounts", () => {
  it("picks the fullest session and weekly windows", () => {
    const base = { resetsAt: null, windowMinutes: null };
    const { session, weekly } = headlineLimits([
      { ...base, label: "a", kind: "session", usedPercent: 10 },
      { ...base, label: "b", kind: "session", usedPercent: 70 },
      { ...base, label: "w", kind: "weekly", usedPercent: 30 },
    ]);
    expect(session?.label).toBe("b");
    expect(weekly?.label).toBe("w");
  });

  it("ranks agents by chats since a time", () => {
    const chat = (agent: string | null, updatedAt: string) => ({
      id: "x",
      environmentId: "e",
      title: "t",
      createdAt: updatedAt,
      updatedAt,
      project: null,
      agent,
      archived: false,
    });
    const since = Date.parse("2026-11-20T00:00:00Z");
    const top = topCounts(
      [
        chat("Scout", "2026-11-26T00:00:00Z"),
        chat("Scout", "2026-11-25T00:00:00Z"),
        chat("Builder", "2026-11-26T00:00:00Z"),
        chat("Builder", "2026-11-01T00:00:00Z"),
        chat(null, "2026-11-26T00:00:00Z"),
      ],
      "agent",
      since,
    );
    expect(top).toEqual([
      { name: "Scout", count: 2 },
      { name: "Builder", count: 1 },
    ]);
  });
});
