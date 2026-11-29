import { describe, expect, it } from "vite-plus/test";

import { heroLines, nameRuns } from "./heroLines";

const gt = (text: string, vars: Record<string, string> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? `{${key}}`);

describe("heroLines", () => {
  it("names you, the lead, the crew and the project", () => {
    const lines = heroLines(
      { you: "Yuvraj", lead: "Homelander", crew: ["Batman"], project: "vzn", hour: 9 },
      gt,
      1,
    );
    expect(lines[0]).toBe("Morning, Yuvraj. What are we shipping?");
    expect(lines).toContain("Homelander is on deck. Where do we start, Yuvraj?");
    expect(lines).toContain("What should we build in vzn?");
    expect(lines.some((line) => line.startsWith("Batman"))).toBe(true);
    expect(lines.every((line) => !line.includes("{"))).toBe(true);
  });

  it("leaves names out when it has none", () => {
    const lines = heroLines({ you: null, lead: null, crew: [], project: null, hour: 23 }, gt, 0);
    expect(lines).toEqual([
      "Up late? Let's make it count.",
      "What are we building today?",
      "Your move.",
    ]);
  });
});

describe("nameRuns", () => {
  it("splits a line around the longest matching names", () => {
    expect(nameRuns("Tony Stark has coffee, Tony.", ["Tony", "Tony Stark"])).toEqual([
      { text: "Tony Stark", name: true, id: "0" },
      { text: " has coffee, ", name: false, id: "1" },
      { text: "Tony", name: true, id: "2" },
      { text: ".", name: false, id: "3" },
    ]);
  });
});
