import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "./agents";
import {
  monthGridStart,
  routineAgent,
  routineDraftFromSchedule,
  routineName,
  routineRunsBetween,
  routineTitle,
  scheduleFromRoutineDraft,
} from "./routines";

const scout = toVznAgent({ name: "scout", description: "Researcher", prompt: "", filePath: "" });
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

describe("routine titles", () => {
  it("names the agent in brackets so each run is that agent's task", () => {
    const title = routineTitle(scout, " Morning briefing ");
    expect(title).toBe("[Scout] Morning briefing");
    expect(routineAgent({ title }, [scout])?.name).toBe("scout");
    expect(routineName({ title })).toBe("Morning briefing");
    expect(routineAgent({ title: "Nightly build" }, [scout])).toBeUndefined();
  });
});

describe("routine schedules", () => {
  it("round-trips each cadence through the form", () => {
    for (const schedule of [
      { type: "fixed_time", timeOfDay: "09:00" },
      { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
      { type: "fixed_time", timeOfDay: "16:00", weekdays: [1, 5] },
      { type: "interval", everyMs: 4 * 3_600_000 },
    ] as const) {
      expect(scheduleFromRoutineDraft(routineDraftFromSchedule(schedule))).toEqual(schedule);
    }
  });

  it("refuses a weekly routine with no days and a one-off in the past", () => {
    const draft = routineDraftFromSchedule(null);
    expect(scheduleFromRoutineDraft({ ...draft, cadence: "weekly", weekdays: [] })).toBeNull();
    expect(
      scheduleFromRoutineDraft({ ...draft, cadence: "once", runAt: "2001-01-01T09:00" }),
    ).toBeNull();
  });
});

describe("routineRunsBetween", () => {
  const now = local(2026, 11, 25, 12);

  it("lists future weekday runs only", () => {
    const runs = routineRunsBetween(
      {
        enabled: true,
        nextRunAt: null,
        schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
      },
      local(2026, 11, 23),
      local(2026, 11, 30),
      now,
    );
    // Wed the 25th at 9:00 has passed; Thu and Fri remain, the weekend is skipped.
    expect(runs).toEqual([local(2026, 11, 26, 9), local(2026, 11, 27, 9)]);
  });

  it("steps intervals from the next run the server planned", () => {
    const runs = routineRunsBetween(
      {
        enabled: true,
        nextRunAt: local(2026, 11, 25, 13).toISOString(),
        schedule: { type: "interval", everyMs: 6 * 3_600_000 },
      },
      local(2026, 11, 25),
      local(2026, 11, 26),
      now,
    );
    expect(runs).toEqual([local(2026, 11, 25, 13), local(2026, 11, 25, 19)]);
  });

  it("shows nothing for a routine that is off", () => {
    expect(
      routineRunsBetween(
        { enabled: false, nextRunAt: null, schedule: { type: "fixed_time", timeOfDay: "09:00" } },
        local(2026, 11, 1),
        local(2026, 12, 1),
        now,
      ),
    ).toEqual([]);
  });
});

it("starts the month grid on the Monday on or before the 1st", () => {
  // November 2026 starts on a Sunday.
  expect(monthGridStart(local(2026, 11, 15), 1)).toEqual(local(2026, 10, 26));
});
