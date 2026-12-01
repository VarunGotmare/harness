import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";

import type { AccessoryId, AgentState, FaceId, ShapeId, VznAgent } from "./agents";
import { AGENT_STATE_TONE } from "./agents";
import { moodForState, type AgentMood } from "./moods";
import {
  drawMoodLayer,
  drawPortraitLayers,
  faceOnly,
  faceShape,
  portraitRuns,
  type FaceShape,
  type FxStyle,
  type PortraitGrid,
  type PortraitMood,
  type PortraitRun,
  type PortraitSpec,
} from "./portraits/portrait";
import type { ShipScale } from "./shipMoments";

type Pixels = ReadonlyArray<readonly [number, number]>;

type Spans = ReadonlyArray<ReadonlyArray<readonly [number, number]>>;

const full = (from: number, to: number) => [[from, to] as const];

// Each body is 10×10; every row lists its filled [first, last] column runs.
const SHAPES: Record<ShapeId, Spans> = {
  round: [full(2, 7), full(1, 8), ...Array(6).fill(full(0, 9)), full(1, 8), full(2, 7)],
  square: [full(1, 8), ...Array(8).fill(full(0, 9)), full(1, 8)],
  wide: [[], [], full(2, 7), full(1, 8), ...Array(4).fill(full(0, 9)), full(1, 8), full(2, 7)],
  drop: [
    full(4, 5),
    full(4, 5),
    full(3, 6),
    full(2, 7),
    full(1, 8),
    full(0, 9),
    full(0, 9),
    full(0, 9),
    full(1, 8),
    full(2, 7),
  ],
  triangle: [
    full(4, 5),
    full(3, 6),
    full(3, 6),
    full(2, 7),
    full(2, 7),
    full(1, 8),
    full(1, 8),
    full(0, 9),
    full(0, 9),
    full(0, 9),
  ],
  diamond: [
    full(4, 5),
    full(3, 6),
    full(2, 7),
    full(1, 8),
    full(0, 9),
    full(0, 9),
    full(1, 8),
    full(2, 7),
    full(3, 6),
    full(4, 5),
  ],
  heart: [
    [
      [1, 3],
      [6, 8],
    ],
    [
      [0, 4],
      [5, 9],
    ],
    full(0, 9),
    full(0, 9),
    full(0, 9),
    full(1, 8),
    full(1, 8),
    full(2, 7),
    full(3, 6),
    full(4, 5),
  ],
  ghost: [
    full(2, 7),
    full(1, 8),
    ...Array(7).fill(full(0, 9)),
    [
      [0, 1],
      [4, 5],
      [8, 9],
    ],
  ],
};

function inside(spans: Spans, x: number, y: number) {
  return (spans[y] ?? []).some(([from, to]) => x >= from && x <= to);
}

const SHINE: Pixels = [
  [2, 1],
  [3, 1],
  [1, 2],
];
const SHADE: Pixels = [
  [8, 7],
  [7, 8],
  [6, 9],
  [5, 9],
  [9, 6],
];

const DOT_EYES: Pixels = [
  [3, 3],
  [3, 4],
  [6, 3],
  [6, 4],
];
const SMILE: Pixels = [
  [2, 6],
  [3, 7],
  [4, 7],
  [5, 7],
  [6, 7],
  [7, 6],
];
const FLAT: Pixels = [
  [4, 7],
  [5, 7],
];
const FROWN: Pixels = [
  [3, 7],
  [4, 6],
  [5, 6],
  [6, 7],
];

const FACES: Record<FaceId, Pixels> = {
  smile: [...DOT_EYES, ...SMILE],
  calm: [...DOT_EYES, [3, 7], [4, 7], [5, 7], [6, 7]],
  grin: [[2, 4], [3, 3], [4, 4], [5, 4], [6, 3], [7, 4], ...SMILE, [4, 8], [5, 8]],
  cool: [
    [1, 3],
    [2, 3],
    [3, 3],
    [4, 3],
    [5, 3],
    [6, 3],
    [7, 3],
    [8, 3],
    [2, 4],
    [3, 4],
    [6, 4],
    [7, 4],
    [5, 7],
    [6, 7],
    [7, 6],
  ],
  wink: [[3, 3], [3, 4], [5, 4], [6, 4], [7, 4], ...SMILE],
  sleepy: [[2, 4], [3, 4], [6, 4], [7, 4], ...FLAT],
  robot: [
    [2, 3],
    [3, 3],
    [2, 4],
    [3, 4],
    [6, 3],
    [7, 3],
    [6, 4],
    [7, 4],
    [2, 7],
    [3, 7],
    [4, 7],
    [5, 7],
    [6, 7],
    [7, 7],
  ],
  cat: [
    [3, 3],
    [3, 4],
    [6, 3],
    [6, 4],
    [3, 6],
    [4, 7],
    [5, 6],
    [6, 7],
  ],
};

type Layer = readonly [fill: string, pixels: Pixels];

const row = (y: number, from: number, to: number): Pixels =>
  Array.from({ length: to - from + 1 }, (_, index) => [from + index, y] as const);
const GOLD = "#f5c84c";
const DARK = "#26262e";
const WHITE = "#f4f4f5";
const PINK = "#f27fd0";
const RED = "#f2667f";
const BLUE = "#6aa6ff";
const GREY = "#9a9aa0";

// Drawn on the same grid as the body; negative rows sit above the head.
const ACCESSORIES: Record<Exclude<AccessoryId, "none">, ReadonlyArray<Layer>> = {
  crown: [
    [
      GOLD,
      [
        [1, -3],
        [4, -3],
        [5, -3],
        [8, -3],
        [1, -2],
        [2, -2],
        [4, -2],
        [5, -2],
        [7, -2],
        [8, -2],
        ...row(-1, 1, 8),
      ],
    ],
    [
      RED,
      [
        [4, -1],
        [5, -1],
      ],
    ],
  ],
  tophat: [
    [DARK, [...row(-4, 2, 7), ...row(-3, 2, 7), ...row(-1, 0, 9)]],
    [RED, row(-2, 2, 7)],
  ],
  cap: [[BLUE, [...row(-2, 2, 7), ...row(-1, 1, 11)]]],
  beanie: [
    [
      WHITE,
      [
        [4, -3],
        [5, -3],
      ],
    ],
    [RED, [...row(-2, 2, 7), ...row(-1, 1, 8)]],
    [WHITE, row(0, 1, 8)],
  ],
  party: [
    [
      GOLD,
      [
        [4, -4],
        [5, -4],
      ],
    ],
    [PINK, [[4, -3], [5, -3], ...row(-2, 3, 6), ...row(-1, 3, 6), ...row(0, 2, 7)]],
    [
      GOLD,
      [
        [4, -2],
        [5, 0],
        [3, 0],
      ],
    ],
  ],
  wizard: [
    ["#a78bfa", [[6, -4], [5, -3], [6, -3], ...row(-2, 4, 6), ...row(-1, 3, 7), ...row(0, 0, 9)]],
    [GOLD, [[4, -1]]],
  ],
  chef: [
    [
      WHITE,
      [[2, -4], [3, -4], [6, -4], [7, -4], ...row(-3, 1, 8), ...row(-2, 1, 8), ...row(-1, 2, 7)],
    ],
    ["#c9c9cf", row(0, 2, 7)],
  ],
  hardhat: [[GOLD, [...row(-2, 3, 6), ...row(-1, 1, 8), ...row(0, 0, 9)]]],
  grad: [
    [DARK, [...row(-3, 3, 6), ...row(-2, 0, 9), ...row(-1, 2, 7)]],
    [
      GOLD,
      [
        [9, -1],
        [9, 0],
        [9, 1],
      ],
    ],
  ],
  headphones: [
    [
      DARK,
      [...row(-2, 2, 7), [1, -1], [8, -1], [0, 0], [9, 0], [-1, 1], [10, 1], [-1, 2], [10, 2]],
    ],
    [
      BLUE,
      [
        [-1, 3],
        [0, 3],
        [-1, 4],
        [0, 4],
        [-1, 5],
        [0, 5],
        [9, 3],
        [10, 3],
        [9, 4],
        [10, 4],
        [9, 5],
        [10, 5],
      ],
    ],
  ],
  glasses: [
    [
      DARK,
      [
        ...row(2, 2, 7),
        [2, 3],
        [4, 3],
        [5, 3],
        [7, 3],
        [2, 4],
        [4, 4],
        [5, 4],
        [7, 4],
        ...row(5, 2, 4),
        ...row(5, 5, 7),
        [1, 3],
        [8, 3],
      ],
    ],
  ],
  bowtie: [
    [
      RED,
      [
        [2, 9],
        [3, 9],
        [6, 9],
        [7, 9],
        [2, 10],
        [3, 10],
        [6, 10],
        [7, 10],
      ],
    ],
    [
      "#c24660",
      [
        [4, 9],
        [5, 9],
      ],
    ],
  ],
  halo: [[GOLD, [...row(-4, 3, 6), [2, -3], [7, -3], ...row(-2, 3, 6)]]],
  bunny: [
    [
      WHITE,
      [-4, -3, -2, -1].flatMap(
        (y) =>
          [
            [2, y],
            [3, y],
            [6, y],
            [7, y],
          ] as const,
      ),
    ],
    [
      PINK,
      [
        [3, -3],
        [3, -2],
        [6, -3],
        [6, -2],
      ],
    ],
  ],
  antenna: [
    [
      GREY,
      [
        [5, -1],
        [5, -2],
        [5, -3],
      ],
    ],
    [
      RED,
      [
        [4, -4],
        [5, -4],
        [6, -4],
      ],
    ],
  ],
  flower: [
    ["#3ecf8e", [[7, 0]]],
    [
      PINK,
      [
        [6, -2],
        [8, -2],
        [7, -3],
        [7, -1],
      ],
    ],
    [GOLD, [[7, -2]]],
  ],
};

const X_EYES: Pixels = [
  [2, 3],
  [4, 3],
  [3, 4],
  [2, 5],
  [4, 5],
  [5, 3],
  [7, 3],
  [6, 4],
  [5, 5],
  [7, 5],
];

const SWEAT = "#7cc8ff";
const ZZZ = "#c8c8d0";
const SPARK = "#c6f432";

// Mood faces: the eyes and mouth swap, and a mark (sweat, "z", a spark) sits off the head.
const MOOD_FEATURES: Partial<Record<AgentMood, Pixels>> = {
  focused: [[2, 2], [3, 3], [7, 2], [6, 3], [3, 4], [6, 4], ...FLAT],
  patient: [[2, 4], [3, 3], [4, 4], [5, 4], [6, 3], [7, 4], ...FLAT],
  sweating: [...DOT_EYES, [2, 7], [3, 6], [4, 7], [5, 6], [6, 7], [7, 6]],
  smug: [
    [2, 3],
    [3, 3],
    [3, 4],
    [6, 3],
    [7, 3],
    [7, 4],
    [4, 7],
    [5, 7],
    [6, 7],
    [7, 6],
  ],
  asleep: [
    [2, 4],
    [3, 4],
    [6, 4],
    [7, 4],
    [5, 7],
  ],
};

const MOOD_MARKS: Partial<Record<AgentMood, ReadonlyArray<Layer>>> = {
  patient: [
    [
      ZZZ,
      [
        [7, -1],
        [9, -1],
        [11, -1],
      ],
    ],
  ],
  sweating: [
    [
      SWEAT,
      [
        [9, 0],
        [9, 1],
        [10, 1],
        [9, 2],
        [10, 2],
      ],
    ],
    ["#e6f6ff", [[8, 1]]],
  ],
  smug: [
    [
      SPARK,
      [
        [10, -2],
        [9, -1],
        [10, -1],
        [11, -1],
        [10, 0],
      ],
    ],
  ],
  asleep: [
    [
      ZZZ,
      [
        [9, -3],
        [10, -3],
        [11, -3],
        [10, -2],
        [9, -1],
        [10, -1],
        [11, -1],
      ],
    ],
  ],
};

/** The eyes and mouth for a face in a mood. Exported for tests. */
export function featuresFor(face: FaceId, mood: AgentMood): Pixels {
  // Starter crew definitions name a character, not a face, so an unknown id falls back.
  const base = FACES[face] ?? FACES.smile;
  if (mood === "blocked") return [...X_EYES, ...FROWN];
  if (mood === "needs-you") {
    // Keep the eyes, swap the mouth for a worried one.
    return [...base.filter(([, y]) => y < 6), ...FROWN];
  }
  return MOOD_FEATURES[mood] ?? base;
}

const featureCache = new Map<string, { eyes: Pixels; mouth: Pixels }>();

// Faces re-render on every tick of the crew; their pixels only change with the mood.
function featurePixels(face: FaceId, mood: AgentMood, shape: ShapeId) {
  const key = `${face}|${mood}|${shape}`;
  let cached = featureCache.get(key);
  if (!cached) {
    const spans = SHAPES[shape];
    const features = featuresFor(face, mood).filter(([x, y]) => inside(spans, x, y));
    cached = {
      eyes: features.filter(([, y]) => y < 6),
      mouth: features.filter(([, y]) => y >= 6),
    };
    featureCache.set(key, cached);
  }
  return cached;
}

/** Failing and stuck faces carry the red dot; a face waiting on you carries the amber one. */
function badgeTone(mood: AgentMood) {
  if (mood === "needs-you") return AGENT_STATE_TONE["needs-you"];
  return mood === "blocked" || mood === "sweating" ? AGENT_STATE_TONE.blocked : null;
}

const isPortraitMood = (mood: AgentMood): mood is PortraitMood =>
  mood === "focused" ||
  mood === "patient" ||
  mood === "sweating" ||
  mood === "smug" ||
  mood === "asleep";

const BLINKS = new Set<FaceId>(["smile", "grin", "calm", "cat"]);

function delayFor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  // A negative delay starts each agent mid-cycle, so the crew never moves in unison.
  return `-${(hash % 60) / 10}s`;
}

const pixel = (fill: string, opacity: string, key: string, x: number, y: number) => (
  <rect fill={fill} fillOpacity={opacity} height="1" key={key} width="1" x={x} y={y} />
);

interface PortraitRuns {
  readonly grid: PortraitGrid;
  readonly moods: Map<PortraitMood, ReadonlyArray<PortraitRun>>;
  readonly base: ReadonlyArray<PortraitRun>;
  readonly blink: ReadonlyArray<PortraitRun>;
  readonly fx?: { readonly style: FxStyle; readonly runs: ReadonlyArray<PortraitRun> };
  readonly frames?: ReadonlyArray<{
    readonly id: string;
    readonly runs: ReadonlyArray<PortraitRun>;
  }>;
}

const runCache = new WeakMap<FaceShape, WeakMap<PortraitSpec, PortraitRuns>>();

function runsFor(spec: PortraitSpec, shape: FaceShape): PortraitRuns {
  let byShape = runCache.get(shape);
  if (!byShape) {
    byShape = new WeakMap();
    runCache.set(shape, byShape);
  }
  const cached = byShape.get(spec);
  if (cached) return cached;
  const layers = drawPortraitLayers(spec, shape);
  const runs: PortraitRuns = {
    grid: layers.base,
    moods: new Map(),
    base: portraitRuns(layers.base),
    blink: portraitRuns(layers.blink),
    ...(layers.fx ? { fx: { style: layers.fx.style, runs: portraitRuns(layers.fx.grid) } } : {}),
    ...(layers.frames
      ? {
          frames: layers.frames.map((grid, index) => ({
            id: `frame-${index}`,
            runs: portraitRuns(grid),
          })),
        }
      : {}),
  };
  byShape.set(spec, runs);
  return runs;
}

function moodRuns(spec: PortraitSpec, runs: PortraitRuns, mood: PortraitMood) {
  let drawn = runs.moods.get(mood);
  if (!drawn) {
    drawn = portraitRuns(drawMoodLayer(mood, spec, runs.grid));
    runs.moods.set(mood, drawn);
  }
  return drawn;
}

const runRects = (runs: ReadonlyArray<PortraitRun>) =>
  runs.map((run) => (
    <rect
      fill={run.fill}
      height="1"
      key={`${run.x}-${run.y}`}
      width={run.width}
      x={run.x}
      y={run.y}
    />
  ));

/** A character's pixel emoticon. Animated, it blinks and now and then plays its signature move. */
export function PortraitFace({
  spec,
  shape = faceShape(undefined),
  state = "idle",
  mood = moodForState(state),
  celebrate = null,
  size = 20,
  animated = false,
  className,
  name,
}: {
  readonly spec: PortraitSpec;
  readonly shape?: FaceShape;
  readonly state?: AgentState;
  readonly mood?: AgentMood;
  /** Plays the signature move big, for a ship moment of this size. */
  readonly celebrate?: ShipScale | null;
  readonly size?: number;
  readonly animated?: boolean;
  readonly className?: string | undefined;
  readonly name?: string;
}) {
  // Small slots show just the face; a neck only reads at a size where there is room for it.
  const runs = runsFor(spec, size < 32 ? faceOnly(shape) : shape);
  const tone = badgeTone(mood);
  const playing = animated || celebrate !== null;
  return (
    <svg
      aria-hidden
      className={cn("vzn-face vzn-portrait shrink-0", className)}
      data-animated={playing || undefined}
      data-mood={mood}
      data-ship={celebrate ?? undefined}
      data-state={state}
      height={size}
      shapeRendering="crispEdges"
      style={
        playing ? ({ "--vzn-delay": delayFor(name ?? "portrait") } as CSSProperties) : undefined
      }
      viewBox="0 0 24 24"
      width={size}
    >
      <g className="vzn-body">
        {runRects(runs.base)}
        {isPortraitMood(mood) ? (
          <g className="vzn-mood">{runRects(moodRuns(spec, runs, mood))}</g>
        ) : null}
        {animated && mood !== "asleep" ? <g className="vzn-blink">{runRects(runs.blink)}</g> : null}
        {playing && runs.fx ? (
          <g className="vzn-fx" data-fx={runs.fx.style}>
            {runRects(runs.fx.runs)}
          </g>
        ) : null}
        {playing && runs.frames
          ? runs.frames.map((frame, index, frames) => (
              <g
                className="vzn-fx"
                data-fx={frames.length === 1 ? "custom" : "frames"}
                key={frame.id}
                style={{ "--vzn-frame": index } as CSSProperties}
              >
                {runRects(frame.runs)}
              </g>
            ))
          : null}
      </g>
      {tone ? (
        <rect
          fill={tone}
          height={6}
          rx={3}
          stroke="var(--color-background)"
          strokeWidth={1.2}
          width={6}
          x={17.5}
          y={17.5}
        />
      ) : null}
    </svg>
  );
}

/** An agent's pixel face in its colour and shape. Its mouth and eyes follow what it is doing. */
export function AgentFace({
  agent,
  state = "idle",
  mood = moodForState(state),
  celebrate = null,
  size = 20,
  animated = false,
  className,
}: {
  readonly agent: Pick<VznAgent, "hex" | "faceId"> &
    Partial<Pick<VznAgent, "shapeId" | "accessoryId" | "portraitSpec" | "faceShape">> & {
      readonly name?: string;
    };
  readonly state?: AgentState;
  /** The expression to wear; it follows `state` when left out. */
  readonly mood?: AgentMood;
  /** Plays the signature move big, for a ship moment of this size. */
  readonly celebrate?: ShipScale | null;
  readonly size?: number;
  readonly animated?: boolean;
  readonly className?: string;
}) {
  if (agent.portraitSpec) {
    return (
      <PortraitFace
        spec={agent.portraitSpec}
        {...(agent.faceShape ? { shape: agent.faceShape } : {})}
        state={state}
        mood={mood}
        celebrate={celebrate}
        size={size}
        animated={animated}
        className={className}
        {...(agent.name ? { name: agent.name } : {})}
      />
    );
  }
  const shapeId = agent.shapeId ?? "round";
  const spans = SHAPES[shapeId];
  const accessory =
    agent.accessoryId === undefined || agent.accessoryId === "none"
      ? null
      : ACCESSORIES[agent.accessoryId];
  const onBody = ([x, y]: readonly [number, number]) => inside(spans, x, y);
  const features = featurePixels(agent.faceId, mood, shapeId);
  const marks = MOOD_MARKS[mood];
  const playing = animated || celebrate !== null;
  const ink = "var(--color-black)";
  return (
    <svg
      aria-hidden
      className={cn("vzn-face shrink-0", className)}
      data-animated={playing || undefined}
      data-blink={(playing && mood === "idle" && BLINKS.has(agent.faceId)) || undefined}
      data-face={agent.faceId}
      data-mood={mood}
      data-ship={celebrate ?? undefined}
      data-state={state}
      height={size}
      overflow="visible"
      shapeRendering="crispEdges"
      style={
        playing
          ? ({ "--vzn-delay": delayFor(agent.name ?? agent.faceId) } as CSSProperties)
          : undefined
      }
      // Accessories draw outside the 10×10 box, so every face keeps its size.
      viewBox="0 0 10 10"
      width={size}
    >
      <g className="vzn-body">
        {spans.flatMap((runs, y) =>
          runs.map(([from, to]) => (
            <rect
              fill={agent.hex}
              height="1"
              key={`b${y}-${from}`}
              width={to - from + 1}
              x={from}
              y={y}
            />
          )),
        )}
        {SHADE.filter(onBody).map(([x, y]) => pixel(ink, "0.22", `s${x}-${y}`, x, y))}
        {SHINE.filter(onBody).map(([x, y]) =>
          pixel("var(--color-white)", "0.55", `h${x}-${y}`, x, y),
        )}
        <g className="vzn-eyes">
          {features.eyes.map(([x, y]) => pixel(ink, "0.88", `e${x}-${y}`, x, y))}
        </g>
        <g className="vzn-mouth">
          {features.mouth.map(([x, y]) => pixel(ink, "0.88", `m${x}-${y}`, x, y))}
        </g>
        {accessory?.flatMap(([fill, pixels], layer) =>
          pixels.map(([x, y]) => pixel(fill, "1", `a${layer}-${x}-${y}`, x, y)),
        )}
        {marks ? (
          <g className="vzn-mood">
            {marks.flatMap(([fill, pixels], layer) =>
              pixels.map(([x, y]) => pixel(fill, "1", `k${layer}-${x}-${y}`, x, y)),
            )}
          </g>
        ) : null}
      </g>
    </svg>
  );
}
