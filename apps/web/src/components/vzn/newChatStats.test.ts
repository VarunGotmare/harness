import { describe, expect, it } from "vite-plus/test";

import {
  badgeGoals,
  badgeLevel,
  badges,
  bestStreak,
  dayKey,
  dotHeights,
  forecastLimit,
  headlineLimits,
  levelFor,
  levelThreshold,
  MAX_BADGE_LEVEL,
  streakDays,
  topCounts,
} from "./newChatStats";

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

describe("bestStreak", () => {
  it("finds the longest run, across a month boundary", () => {
    expect(
      bestStreak(new Set(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-03", "2026-11-04"])),
    ).toBe(3);
  });

  it("is zero with no days", () => {
    expect(bestStreak(new Set())).toBe(0);
  });
});

describe("levelFor", () => {
  it("starts at level 1", () => {
    expect(levelFor(0)).toMatchObject({
      level: 1,
      title: "Rookie",
      tier: "bronze",
      progress: 0,
      toNext: 200_000,
    });
  });

  it("doubles the step each level", () => {
    expect(levelThreshold(2)).toBe(200_000);
    expect(levelThreshold(3)).toBe(600_000);
    expect(levelFor(21_900_000)).toMatchObject({
      level: 7,
      title: "Mainframe Mage",
      nextTitle: "Neural Overlord",
      tier: "diamond",
    });
    expect(levelFor(21_900_000).toNext).toBe(25_400_000 - 21_900_000);
  });
});

describe("badges", () => {
  it("levels each kind of challenge from your own activity", () => {
    const at = (hour: number, lastsHours = 0) => ({
      createdAt: new Date(2026, 10, 28, hour).toISOString(),
      updatedAt: new Date(2026, 10, 28, hour + lastsHours).toISOString(),
    });
    const shelf = badges({
      chats: [
        { ...at(2, 4), agent: "Forge" },
        ...Array.from({ length: 5 }, () => ({ ...at(14), agent: "Scout" })),
      ],
      bestStreak: 8,
      peakDayTokens: 2_400_000,
      cacheSharePercent: 85.2,
    });
    const byId = Object.fromEntries(shelf.map((badge) => [badge.id, badge]));
    expect(byId.veteran).toMatchObject({ value: 6, level: 0, tier: null, next: 10 });
    expect(byId.marathon?.value).toBe(4);
    expect(byId["night-owl"]?.level).toBe(1);
    expect(byId.streak).toMatchObject({ value: 8, tier: "silver", step: 1 });
    expect(byId["cache-wizard"]?.tier).toBe("diamond");
  });

  it("has 20 rising goals per badge, from easy to months of work", () => {
    const goals = badgeGoals("streak");
    expect(goals).toHaveLength(MAX_BADGE_LEVEL);
    expect(goals[0]).toBe(3);
    expect(goals.at(-1)).toBe(370);
    expect(goals.every((goal, index) => index === 0 || goal > (goals[index - 1] ?? 0))).toBe(true);
  });

  it("is locked below the first goal and stops at Mythic IV", () => {
    expect(badgeLevel("streak", 2)).toMatchObject({ level: 0, tier: null, step: 0, next: 3 });
    expect(badgeLevel("streak", 400)).toMatchObject({
      level: 20,
      tier: "mythic",
      step: 4,
      next: null,
    });
  });
});

describe("dotHeights", () => {
  it("scales to the busiest day and lights one dot for any use", () => {
    expect(dotHeights([0, 10, 100, 50], 6)).toEqual([0, 1, 6, 3]);
    expect(dotHeights([0, 0], 6)).toEqual([0, 0]);
  });
});
