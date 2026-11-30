import { describe, expect, it } from "vite-plus/test";

import { formatElapsed } from "./agents";

describe("formatElapsed", () => {
  const start = "2026-11-30T10:00:00.000Z";
  const startMs = Date.parse(start);

  it("counts from the start to the given now, so a ticking clock moves it", () => {
    expect(formatElapsed(start, startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs + 1_000)).toBe("0:01");
    expect(formatElapsed(start, startMs + 75_000)).toBe("1:15");
    expect(formatElapsed(start, startMs + 61 * 60_000)).toBe("61:00");
  });

  it("shows 0:00 for a missing, bad or future start", () => {
    expect(formatElapsed(null, startMs)).toBe("0:00");
    expect(formatElapsed(undefined, startMs)).toBe("0:00");
    expect(formatElapsed("not a date", startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs - 5_000)).toBe("0:00");
  });
});
