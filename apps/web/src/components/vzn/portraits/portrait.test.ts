import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "../agents";
import { CHARACTER_SKINS } from "./characters";
import { drawPortrait, parsePortraitSpec, PORTRAIT_SIZE, portraitRuns } from "./portrait";

describe("character portraits", () => {
  it("draws every character on the 32×32 grid with unique ids", () => {
    expect(new Set(CHARACTER_SKINS.map((skin) => skin.id)).size).toBe(CHARACTER_SKINS.length);
    for (const skin of CHARACTER_SKINS) {
      const grid = drawPortrait(skin.spec);
      expect(grid).toHaveLength(PORTRAIT_SIZE * PORTRAIT_SIZE);
      expect(portraitRuns(grid).length).toBeGreaterThan(50);
    }
  });

  it("keeps the parts it knows from a hand-written portrait and drops the rest", () => {
    const spec = parsePortraitSpec(
      JSON.stringify({
        skin: "#efc4a0",
        outfit: "suit",
        outfitColor: "#1c1c22",
        hairStyle: "mohawk",
        hat: "fedora",
        hatColor: "red",
        extras: ["scar", "laser-eyes"],
      }),
    );
    expect(spec).toEqual({
      skin: "#efc4a0",
      outfit: "suit",
      outfitColor: "#1c1c22",
      hat: "fedora",
      extras: ["scar"],
    });
    expect(parsePortraitSpec("{ not json")).toBeUndefined();
    expect(parsePortraitSpec(JSON.stringify({ outfit: "suit" }))).toBeUndefined();
  });

  it("names an agent after its character and prefers a custom portrait", () => {
    const walter = toVznAgent({
      name: "walter",
      face: "walter",
      description: "",
      prompt: "",
      filePath: "",
    });
    expect(walter.label).toBe("Walter White");
    expect(walter.portraitSpec?.hat).toBe("porkpie");
    const custom = toVznAgent({
      name: "walter",
      face: "walter",
      portrait: JSON.stringify({ skin: "#8ab060", outfit: "robe", outfitColor: "#8a6a4a" }),
      description: "",
      prompt: "",
      filePath: "",
    });
    expect(custom.portraitSpec?.skin).toBe("#8ab060");
  });
});
