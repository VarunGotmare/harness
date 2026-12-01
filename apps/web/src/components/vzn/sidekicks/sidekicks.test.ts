import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "../agents";
import { parsePortraitSpec } from "../portraits/portrait";
import defaultSidekicks from "./defaultSidekicks.json";
import {
  assignSidekickNames,
  clampSidekickName,
  DEFAULT_SIDEKICK_ROSTERS,
  deriveSidekickLook,
  mergeDesignedRoster,
  needsSidekickDesign,
  parseDesignedSidekicks,
  parseSidekickRoster,
  sidekickFaceSchema,
  sidekickLook,
  sidekickRoster,
  strictPortraitSpec,
  strictSidekickFace,
  type SidekickEntry,
} from "./sidekicks";

const entries = (...names: string[]): ReadonlyArray<SidekickEntry> =>
  names.map((name) => ({ name }));
const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

describe("assignSidekickNames", () => {
  it("hands out roster names in order while the earlier ones still run", () => {
    const names = assignSidekickNames("Batman", entries("Robin", "Alfred"), [
      { key: "b", startedAt: at(2), endedAt: null },
      { key: "a", startedAt: at(1), endedAt: null },
    ]);
    expect(names.get("a")?.name).toBe("Robin");
    expect(names.get("b")?.name).toBe("Alfred");
  });

  it("rotates a name back in once its holder finished", () => {
    const names = assignSidekickNames("Batman", entries("Robin", "Alfred"), [
      { key: "a", startedAt: at(1), endedAt: at(3) },
      { key: "b", startedAt: at(2), endedAt: null },
      { key: "c", startedAt: at(4), endedAt: null },
    ]);
    expect([...names.values()].map((name) => name.name)).toEqual(["Robin", "Alfred", "Robin"]);
  });

  it("falls back to numbered parent names when the roster runs out or is empty", () => {
    const full = assignSidekickNames("Batman", entries("Robin"), [
      { key: "a", startedAt: at(1), endedAt: null },
      { key: "b", startedAt: at(2), endedAt: null },
      { key: "c", startedAt: at(3), endedAt: null },
    ]);
    expect([...full.values()].map((name) => name.name)).toEqual([
      "Robin",
      "Batman · 1",
      "Batman · 2",
    ]);
    expect(full.get("b")?.entry).toBeNull();
    const empty = assignSidekickNames(
      "Bob",
      [],
      [
        { key: "a", startedAt: at(1), endedAt: at(2) },
        { key: "b", startedAt: at(3), endedAt: null },
      ],
    );
    // The first fallback number is free again after its holder finished.
    expect([...empty.values()].map((name) => name.name)).toEqual(["Bob · 1", "Bob · 1"]);
  });

  it("skips names the crew already uses", () => {
    const names = assignSidekickNames(
      "Batman",
      entries("Bob", "Robin"),
      [{ key: "a", startedAt: at(1), endedAt: null }],
      ["Bob", "Batman"],
    );
    expect(names.get("a")?.name).toBe("Robin");
  });
});

describe("rosters", () => {
  it("parses a saved roster leniently, dropping blank and repeated names and bad faces", () => {
    const roster = parseSidekickRoster(
      JSON.stringify([
        { name: "  Robin  ", role: "Scout", face: { accessory: "cap" }, source: "user" },
        { name: "robin" },
        { name: "" },
        { name: "Alfred", face: { skin: "nope" } },
        "junk",
      ]),
    );
    expect(roster).toEqual([
      { name: "Robin", role: "Scout", face: { accessory: "cap" }, source: "user" },
      { name: "Alfred" },
    ]);
    expect(parseSidekickRoster("not json")).toBeUndefined();
    expect(parseSidekickRoster(undefined)).toBeUndefined();
  });

  it("uses the agent's own roster, else the built-in default, else none", () => {
    const own = { name: "batman", sidekicks: JSON.stringify([{ name: "Kit" }]) };
    expect(sidekickRoster(own).map((entry) => entry.name)).toEqual(["Kit"]);
    expect(sidekickRoster({ name: "batman" }).map((entry) => entry.name)).toContain("Robin");
    expect(sidekickRoster({ name: "someone-new" })).toEqual([]);
    expect(needsSidekickDesign({ name: "someone-new" })).toBe(true);
    expect(needsSidekickDesign({ name: "batman" })).toBe(false);
    expect(needsSidekickDesign({ name: "someone-new", sidekicks: "[]" })).toBe(false);
  });

  it("ships every hand-designed default with a face the app draws", () => {
    const data = defaultSidekicks as Record<string, ReadonlyArray<{ face: unknown }>>;
    for (const [agent, list] of Object.entries(data)) {
      expect(agent).toMatch(/^[a-z0-9][a-z0-9-]{0,47}$/);
      expect(DEFAULT_SIDEKICK_ROSTERS.get(agent)).toHaveLength(list.length);
      for (const entry of list) {
        expect(strictPortraitSpec(entry.face)).not.toBeNull();
        expect(parsePortraitSpec(JSON.stringify(entry.face))).toBeDefined();
      }
    }
  });

  it("keeps the user's entries when a new design comes in", () => {
    const merged = mergeDesignedRoster(
      [
        { name: "Mine", source: "user" },
        { name: "Old", source: "designed" },
      ],
      [{ name: "New" }, { name: "mine" }],
    );
    expect(merged).toEqual([
      { name: "Mine", source: "user" },
      { name: "New", source: "designed" },
    ]);
  });
});

describe("design pass", () => {
  const goodFace = {
    skin: "#efc4a0",
    hair: "#3a2a1a",
    hairStyle: "messy",
    expression: "happy",
    hat: "cap",
    extras: ["freckles"],
  };

  it("keeps valid designs from a fenced model reply", () => {
    const reply = [
      "Here you go:",
      "```json",
      JSON.stringify([
        { name: "Pip", role: "Checks sources", face: goodFace },
        { name: "Moss", role: "Files notes", face: { color: "purple", accessory: "beanie" } },
        { name: "Wren", role: "Tidies", face: { skin: "#efc4a0", hat: "sombrero" } },
      ]),
      "```",
    ].join("\n");
    const designed = parseDesignedSidekicks(reply);
    expect(designed?.map((entry) => entry.name)).toEqual(["Pip", "Moss", "Wren"]);
    expect(designed?.[0]?.face).toEqual(goodFace);
    expect(designed?.[1]?.face).toEqual({ color: "purple", accessory: "beanie" });
    // A face with one unknown value is rejected whole; the sidekick then wears a derived face.
    expect(designed?.[2]?.face).toBeUndefined();
    expect(designed?.every((entry) => entry.source === "designed")).toBe(true);
  });

  it("clamps names to plain text and drops the crew's names", () => {
    const designed = parseDesignedSidekicks(
      JSON.stringify([
        { name: "<b>Sir Reginald Wiggleton the Third</b>", role: "x".repeat(200) },
        { name: "Batman" },
        { name: 42 },
      ]),
      ["Batman"],
    );
    expect(designed).toHaveLength(1);
    expect(designed?.[0]?.name).toBe("b Sir Reginald Wiggleton");
    expect(designed?.[0]?.name.length).toBeLessThanOrEqual(24);
    expect(designed?.[0]?.role?.length).toBeLessThanOrEqual(80);
    expect(clampSidekickName("  \u0000  ")).toBeNull();
  });

  it("returns null for anything that isn't a usable array, so the caller falls back", () => {
    expect(parseDesignedSidekicks("Sorry, I can't do that.")).toBeNull();
    expect(parseDesignedSidekicks("[not json")).toBeNull();
    expect(parseDesignedSidekicks(JSON.stringify({ name: "Pip" }))).toBeNull();
    expect(parseDesignedSidekicks(JSON.stringify([{ role: "no name" }]))).toBeNull();
  });

  it("rejects faces with unknown keys, bad colours or pixels off the palette", () => {
    expect(strictSidekickFace({ skin: "#efc4a0", wings: true })).toBeNull();
    expect(strictSidekickFace({ skin: "red" })).toBeNull();
    expect(strictSidekickFace({ skin: "#efc4a0", extras: ["tattoo"] })).toBeNull();
    expect(
      strictSidekickFace({ skin: "#efc4a0", palette: { m: "#000000" }, pixels: ["..mx"] }),
    ).toBeNull();
    expect(
      strictSidekickFace({ skin: "#efc4a0", palette: { m: "#000000" }, pixels: ["..mm"] }),
    ).not.toBeNull();
    expect(strictSidekickFace({ accessory: "jetpack" })).toBeNull();
    expect(strictSidekickFace({})).toBeNull();
  });

  it("describes the schema from the app's own lists", () => {
    const schema = sidekickFaceSchema();
    expect(schema).toContain("freckles");
    expect(schema).toContain("headphones");
  });
});

describe("sidekick faces", () => {
  const portraitParent = toVznAgent({
    name: "batman",
    filePath: "",
    prompt: "",
    description: "",
    color: "purple",
    portrait: JSON.stringify({
      skin: "#efc4a0",
      hair: "#141418",
      beard: "stubble",
      hat: "fedora",
      extras: ["scar"],
      mask: "cowl",
      maskColor: "#222222",
    }),
  } as never);
  const blobParent = toVznAgent({
    name: "bob",
    filePath: "",
    prompt: "",
    description: "",
    color: "green",
    face: "grin",
    accessory: "hardhat",
  } as never);

  it("derives a junior portrait in the parent's palette", () => {
    const look = deriveSidekickLook(portraitParent, "Robin");
    expect(look.portraitSpec?.skin).toBe("#efc4a0");
    expect(look.portraitSpec?.hair).toBe("#141418");
    expect(look.portraitSpec?.beard).toBeUndefined();
    expect(look.portraitSpec?.mask).toBeUndefined();
    expect(look.portraitSpec?.hat).not.toBe("fedora");
    expect(look.portraitSpec?.extras).not.toContain("scar");
    expect(
      look.portraitSpec?.extras?.some((extra) => extra === "freckles" || extra === "blush"),
    ).toBe(true);
    expect(deriveSidekickLook(portraitParent, "Robin")).toEqual(look);
  });

  it("derives a blob face in the parent's colour with a different accessory", () => {
    const look = deriveSidekickLook(blobParent, "Bob · 1");
    expect(look.hex).toBe(blobParent.hex);
    expect(look.faceId).not.toBe("grin");
    expect(look.accessoryId).not.toBe("hardhat");
    expect(look.accessoryId).not.toBe("none");
    expect(look.portraitSpec).toBeUndefined();
  });

  it("prefers a designed face over the derived one", () => {
    const face = { skin: "#aabbcc", hairStyle: "bob" as const };
    expect(sidekickLook(portraitParent, "Kit", { name: "Kit", face }).portraitSpec).toEqual(face);
    const blob = sidekickLook(blobParent, "Kit", {
      name: "Kit",
      face: { color: "red", accessory: "crown" },
    });
    expect(blob.accessoryId).toBe("crown");
    expect(blob.hex).toBe("#f2667f");
  });
});
