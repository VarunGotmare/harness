import { describe, expect, it } from "vite-plus/test";

import { buildSidekicksPrompt } from "./sidekicks.ts";

describe("buildSidekicksPrompt", () => {
  it("gives the model the agent, its face, the schema and the names to avoid", () => {
    const prompt = buildSidekicksPrompt({
      name: "Scout",
      description: "Researches the web.",
      role: "Researcher",
      color: "purple",
      hex: "#a78bfa",
      face: '{"skin":"#efc4a0"}',
      faceSchema: "hat: cap | beanie",
      avoid: ["Batman", "Bob"],
    });
    expect(prompt).toContain("Name: Scout");
    expect(prompt).toContain("Colour: purple #a78bfa");
    expect(prompt).toContain('{"skin":"#efc4a0"}');
    expect(prompt).toContain("hat: cap | beanie");
    expect(prompt).toContain("Never use these names, the crew has them: Batman, Bob");
    expect(prompt).toContain("Return only a JSON array of 3 objects");
  });
});
