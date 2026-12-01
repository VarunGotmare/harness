/**
 * Crew motifs: each agent's 2–3 note signature, derived from its name and colour and drawn from
 * one shared pentatonic scale so motifs that overlap never clash. Synthesized with WebAudio; no
 * audio files. Every cue is short and quiet.
 */

export type MotifEvent = "start" | "finish" | "needs-you" | "ship";

export interface CrewMotif {
  readonly wave: "sine" | "triangle";
  /** Rising notes played when the agent's thread starts, in Hz. */
  readonly start: ReadonlyArray<number>;
  /** The same notes settling home when it finishes, in Hz. */
  readonly finish: ReadonlyArray<number>;
  /** One soft, unresolved note when it needs you, in Hz. */
  readonly needsYou: number;
}

/** C major pentatonic over two octaves, as MIDI notes: C D E G A, C D E G A. */
export const PENTATONIC_MIDI = [60, 62, 64, 67, 69, 72, 74, 76, 79, 81] as const;
/** Degrees that land on C, where a finish resolves. */
const TONIC_DEGREES = [0, 5] as const;
/** D and A pull away from home, so a lone needs-you note sounds unfinished. */
const UNRESOLVED_DEGREES = [1, 4, 6, 9] as const;

const NOTE_SPACING_S = 0.07;
const NOTE_LENGTH_S = 0.11;
/** Peak gain; quiet next to the existing notification sounds. */
const MOTIF_GAIN = 0.06;

export const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The scale degrees of a motif; pure, so the same agent always sounds the same. */
export function motifDegrees(seed: { readonly name: string; readonly hex: string }): {
  readonly start: ReadonlyArray<number>;
  readonly finish: ReadonlyArray<number>;
  readonly needsYou: number;
  readonly wave: CrewMotif["wave"];
} {
  const hash = hashString(`${seed.name.toLowerCase()}|${seed.hex.toLowerCase()}`);
  const length = hash & 1 ? 3 : 2;
  const root = (hash >>> 1) % 5;
  const steps = [1 + ((hash >>> 4) & 1), 1 + ((hash >>> 5) & 1)];
  const start = [root];
  for (let index = 1; index < length; index += 1) {
    start.push(Math.min(PENTATONIC_MIDI.length - 1, start[index - 1]! + steps[index - 1]!));
  }
  const top = start[start.length - 1]!;
  // Resolve down onto the nearest C at or below the motif's top note.
  const home = TONIC_DEGREES.toReversed().find((degree) => degree <= top) ?? 0;
  const settling =
    top === home ? [top + 2, top] : [top, ...(length === 3 ? [start[1]!] : []), home];
  const finish = settling.filter((degree, index) => degree !== settling[index - 1]);
  const needsYou = UNRESOLVED_DEGREES[(hash >>> 6) % UNRESOLVED_DEGREES.length]!;
  return {
    start,
    finish: finish.map((degree) => Math.min(PENTATONIC_MIDI.length - 1, degree)),
    needsYou,
    wave: (hash >>> 8) & 1 ? "triangle" : "sine",
  };
}

export function crewMotif(seed: { readonly name: string; readonly hex: string }): CrewMotif {
  const degrees = motifDegrees(seed);
  const hz = (degree: number) => midiToHz(PENTATONIC_MIDI[degree]!);
  return {
    wave: degrees.wave,
    start: degrees.start.map(hz),
    finish: degrees.finish.map(hz),
    needsYou: hz(degrees.needsYou),
  };
}

/** A gentle motif for threads that belong to no agent and no lead. */
export const NEUTRAL_MOTIF: CrewMotif = {
  wave: "sine",
  start: [midiToHz(64), midiToHz(67)],
  finish: [midiToHz(67), midiToHz(60)],
  needsYou: midiToHz(62),
};

function motifNotes(motif: CrewMotif, event: MotifEvent): ReadonlyArray<number> {
  if (event === "ship") {
    // The motif's first and last rising notes, then up an octave from the first: a tiny fanfare.
    const first = motif.start[0]!;
    return [first, motif.start[motif.start.length - 1]!, first * 2];
  }
  return event === "start" ? motif.start : event === "finish" ? motif.finish : [motif.needsYou];
}

/** How long a cue sounds, in seconds; always under 300 ms. */
export function motifDurationS(motif: CrewMotif, event: MotifEvent): number {
  const notes = motifNotes(motif, event).length;
  return (notes - 1) * NOTE_SPACING_S + NOTE_LENGTH_S + (event === "needs-you" ? 0.06 : 0);
}

/** Short vibrations for phones that support them (Android; iOS ignores them). */
export const MOTIF_VIBRATION: Readonly<Record<MotifEvent, ReadonlyArray<number>>> = {
  start: [12],
  finish: [18, 50, 18],
  "needs-you": [40, 70, 40],
  ship: [18, 40, 18, 40, 30],
};

/** Schedules one cue on a running context. Returns when it ends, on the context's clock. */
export function playMotif(context: AudioContext, motif: CrewMotif, event: MotifEvent): number {
  const notes = motifNotes(motif, event);
  const begin = context.currentTime + 0.01;
  const output = context.createGain();
  output.gain.value = 1;
  output.connect(context.destination);
  notes.forEach((frequency, index) => {
    const at = begin + index * NOTE_SPACING_S;
    const length = NOTE_LENGTH_S + (event === "needs-you" ? 0.06 : 0);
    const oscillator = context.createOscillator();
    oscillator.type = motif.wave;
    oscillator.frequency.value = frequency;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(MOTIF_GAIN, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.start(at);
    oscillator.stop(at + length + 0.02);
  });
  const end = begin + motifDurationS(motif, event);
  setTimeout(() => output.disconnect(), Math.ceil((end - context.currentTime + 0.1) * 1000));
  return end;
}
