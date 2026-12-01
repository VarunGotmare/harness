import { describe, expect, it } from "vite-plus/test";

import {
  NEUTRAL_MOTIF,
  PENTATONIC_MIDI,
  crewMotif,
  midiToHz,
  motifDegrees,
  motifDurationS,
  type MotifEvent,
} from "./crewMotifs";

const CREW = [
  { name: "kratos", hex: "#6aa6ff" },
  { name: "batman", hex: "#a78bfa" },
  { name: "bob", hex: "#3ecf8e" },
  { name: "walter", hex: "#3ecf8e" },
  { name: "arthur", hex: "#f5c84c" },
  { name: "thanos", hex: "#5ad1e6" },
];
const SCALE_HZ = new Set(PENTATONIC_MIDI.map((midi) => midiToHz(midi)));
const EVENTS: ReadonlyArray<MotifEvent> = ["start", "finish", "needs-you", "ship"];

describe("crew motifs", () => {
  it("is deterministic for an agent's name and colour", () => {
    expect(crewMotif(CREW[0]!)).toEqual(crewMotif({ name: "Kratos", hex: "#6AA6FF" }));
  });

  it("differs between agents", () => {
    const signatures = new Set(CREW.map((agent) => JSON.stringify(motifDegrees(agent))));
    expect(signatures.size).toBeGreaterThan(1);
  });

  it("uses only notes from the shared pentatonic scale", () => {
    for (const agent of CREW) {
      const motif = crewMotif(agent);
      for (const hz of [...motif.start, ...motif.finish, motif.needsYou]) {
        expect(SCALE_HZ.has(hz)).toBe(true);
      }
    }
  });

  it("rises on start, settles on C when finishing, and leaves needs-you unresolved", () => {
    for (let index = 0; index < 200; index += 1) {
      const degrees = motifDegrees({ name: `agent-${index}`, hex: "#f2667f" });
      expect(degrees.start.length).toBeGreaterThanOrEqual(2);
      expect(degrees.start.length).toBeLessThanOrEqual(3);
      for (let note = 1; note < degrees.start.length; note += 1) {
        expect(degrees.start[note]!).toBeGreaterThan(degrees.start[note - 1]!);
      }
      expect([0, 5]).toContain(degrees.finish.at(-1));
      expect(degrees.finish.length).toBeGreaterThanOrEqual(2);
      expect([0, 5]).not.toContain(degrees.needsYou);
    }
  });

  it("keeps every cue under 300 ms", () => {
    for (const motif of [...CREW.map(crewMotif), NEUTRAL_MOTIF]) {
      for (const event of EVENTS) expect(motifDurationS(motif, event)).toBeLessThan(0.3);
    }
  });
});
