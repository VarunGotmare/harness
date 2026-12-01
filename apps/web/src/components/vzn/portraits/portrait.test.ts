import { describe, expect, it } from "vite-plus/test";

import { renameInPrompt, toVznAgent } from "../agents";
import { CHARACTER_SKINS } from "./characters";
import {
  drawMoodLayer,
  drawPortraitLayers,
  FACE_SHAPES,
  faceOnly,
  parsePortraitSpec,
  PORTRAIT_MOODS,
  PORTRAIT_SIZE,
  portraitRuns,
} from "./portrait";

describe("character portraits", () => {
  it("draws every character on the same grid, with a blink and any signature move", () => {
    expect(new Set(CHARACTER_SKINS.map((skin) => skin.id)).size).toBe(CHARACTER_SKINS.length);
    for (const skin of CHARACTER_SKINS) {
      const layers = drawPortraitLayers(skin.spec);
      expect(layers.base).toHaveLength(PORTRAIT_SIZE * PORTRAIT_SIZE);
      expect(portraitRuns(layers.base).length).toBeGreaterThan(30);
      if (skin.spec.fx) expect(portraitRuns(layers.fx!.grid).length).toBeGreaterThan(0);
    }
  });

  it("draws every mood over every character as a small overlay", () => {
    for (const skin of CHARACTER_SKINS) {
      const { base } = drawPortraitLayers(skin.spec);
      const drawn = PORTRAIT_MOODS.map((mood) => drawMoodLayer(mood, skin.spec, base));
      for (const grid of drawn) {
        expect(grid).toHaveLength(PORTRAIT_SIZE * PORTRAIT_SIZE);
        // An overlay, not a new face: only a few pixels change.
        expect(grid.filter(Boolean).length).toBeLessThan(96);
      }
      // The marks off the face (dots, sweat, spark, "z") always show, even behind shades.
      for (const grid of drawn.slice(1)) expect(grid.filter(Boolean).length).toBeGreaterThan(0);
    }
  });

  it("keeps the parts it knows from a hand-written portrait and drops the rest", () => {
    const spec = parsePortraitSpec(
      JSON.stringify({
        skin: "#efc4a0",
        expression: "angry",
        fx: "laser",
        hairStyle: "mohawk",
        hat: "fedora",
        hatColor: "red",
        extras: ["scar", "laser-eyes"],
      }),
    );
    expect(spec).toEqual({
      skin: "#efc4a0",
      expression: "angry",
      fx: "laser",
      hat: "fedora",
      extras: ["scar"],
    });
    expect(parsePortraitSpec("{ not json")).toBeUndefined();
    expect(parsePortraitSpec(JSON.stringify({ hat: "fedora" }))).toBeUndefined();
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

  it("swaps the old name for the new one in an agent's instructions", () => {
    expect(
      renameInPrompt(
        "Your name in VZN is Atlas. Atlas leads; atlas-style notes stay. Atlantis too.",
        ["atlas", "Atlas"],
        "Homelander",
      ),
    ).toBe(
      "Your name in VZN is Homelander. Homelander leads; atlas-style notes stay. Atlantis too.",
    );
    expect(
      renameInPrompt(
        "Your name in VZN is Walter White.",
        ["walter", "Walter White"],
        "Saul Goodman",
      ),
    ).toBe("Your name in VZN is Saul Goodman.");
  });

  it("draws hand-drawn pixels and frames from the palette, and drops broken ones", () => {
    const row = (x: number, key: string) => ".".repeat(x) + key;
    const spec = parsePortraitSpec(
      JSON.stringify({
        skin: "#c68a5e",
        palette: { c: "#1d2a5a", h: "#ff2d55", bad: "#000000", z: "red" },
        pixels: [row(10, "cc"), row(10, "zz")],
        fxFrames: [[], [".", "", row(6, "h")], [".", "", row(15, "h")]],
      }),
    );
    expect(spec?.palette).toEqual({ c: "#1d2a5a", h: "#ff2d55" });
    expect(spec?.fxFrames).toHaveLength(2);
    const layers = drawPortraitLayers(spec!);
    expect(layers.base[10]).toBe("#1d2a5a");
    expect(layers.base[24 + 10]).not.toBe("red");
    expect(layers.fx).toBeUndefined();
    expect(layers.frames?.[0]?.[2 * 24 + 6]).toBe("#ff2d55");
    expect(layers.frames?.[1]?.[2 * 24 + 15]).toBe("#ff2d55");
  });

  it("draws every character on every built-in style, and keeps parts on the head", () => {
    const rounded = FACE_SHAPES.find((shape) => shape.id === "rounded")!;
    for (const skin of CHARACTER_SKINS) {
      const { base } = drawPortraitLayers(skin.spec, rounded);
      expect(base.filter(Boolean).length).toBeGreaterThan(150);
    }
    const walter = CHARACTER_SKINS.find((skin) => skin.id === "walter")!.spec;
    const boxed = drawPortraitLayers(walter).base;
    const round = drawPortraitLayers(walter, rounded).base;
    expect(boxed[19 * 24 + 2]).toBeTruthy();
    expect(round[19 * 24 + 2]).toBeNull();
    expect(faceOnly(rounded).rows.join("")).not.toContain("n");
    const agent = toVznAgent({
      name: "walter",
      face: "walter",
      faceStyle: "rounded",
      description: "",
      prompt: "",
      filePath: "",
    });
    expect(agent.faceShape.id).toBe("rounded");
  });
});
