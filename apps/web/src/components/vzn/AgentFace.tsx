import { cn } from "~/lib/utils";

import type { AgentState, FaceId, VznAgent } from "./agents";

type Pixels = ReadonlyArray<readonly [number, number]>;

// A 10×10 round body: each row is [first, last] filled column.
const BODY_SPANS: ReadonlyArray<readonly [number, number]> = [
  [2, 7],
  [1, 8],
  [0, 9],
  [0, 9],
  [0, 9],
  [0, 9],
  [0, 9],
  [0, 9],
  [1, 8],
  [2, 7],
];
const BODY = BODY_SPANS.map(([from, to], y) => ({ from, to, y }));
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

function featuresFor(face: FaceId, state: AgentState): Pixels {
  const base = FACES[face];
  if (state === "blocked") return [...X_EYES, ...FROWN];
  if (state === "needs-you") {
    // Keep the eyes, swap the mouth for a worried one.
    return [...base.filter(([, y]) => y < 6), ...FROWN];
  }
  return base;
}

/** An agent's pixel face in its colour. Its mouth and eyes follow what the agent is doing. */
export function AgentFace({
  agent,
  state = "idle",
  size = 20,
  className,
}: {
  readonly agent: Pick<VznAgent, "hex" | "faceId">;
  readonly state?: AgentState;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden
      className={cn("shrink-0", className)}
      height={size}
      shapeRendering="crispEdges"
      viewBox="0 0 10 10"
      width={size}
    >
      {BODY.map(({ from, to, y }) => (
        <rect fill={agent.hex} height="1" key={`b${y}`} width={to - from + 1} x={from} y={y} />
      ))}
      {SHADE.map(([x, y]) => (
        <rect
          fill="var(--color-black)"
          fillOpacity="0.22"
          height="1"
          key={`s${x}-${y}`}
          width="1"
          x={x}
          y={y}
        />
      ))}
      {SHINE.map(([x, y]) => (
        <rect
          fill="var(--color-white)"
          fillOpacity="0.55"
          height="1"
          key={`h${x}-${y}`}
          width="1"
          x={x}
          y={y}
        />
      ))}
      {featuresFor(agent.faceId, state).map(([x, y]) => (
        <rect
          fill="var(--color-black)"
          fillOpacity="0.88"
          height="1"
          key={`f${x}-${y}`}
          width="1"
          x={x}
          y={y}
        />
      ))}
    </svg>
  );
}
