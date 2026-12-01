/**
 * Character faces as pixel emoticons: every character is the same square face with a bold
 * outline, and only their features change (hair, hat, beard, mask, expression). A face is a
 * few lines of data, so Claude can design one too.
 */

export const PORTRAIT_SIZE = 24;

export const EXPRESSIONS = ["calm", "angry", "smug", "happy", "sad", "sly"] as const;
export type Expression = (typeof EXPRESSIONS)[number];

export const HAIR_STYLES = [
  "short",
  "slick",
  "sidepart",
  "messy",
  "long",
  "ponytail",
  "braids",
  "bob",
  "bald",
  "balding",
  "buzz",
  "spiky",
  "combover",
  "wisps",
  "undercut",
  "anime",
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const BEARD_STYLES = ["full", "stubble", "goatee", "anchor", "mustache"] as const;
export type BeardStyle = (typeof BEARD_STYLES)[number];

export const MOUTH_STYLES = ["flat", "smile", "smirk", "grin", "frown", "wide"] as const;
export type MouthStyle = (typeof MOUTH_STYLES)[number];

export const GLASSES_STYLES = ["round", "thick", "shades", "rimless", "huge"] as const;
export type GlassesStyle = (typeof GLASSES_STYLES)[number];

export const HAT_STYLES = [
  "porkpie",
  "fedora",
  "cowboy",
  "flatcap",
  "deerstalker",
  "cap",
  "beanie",
] as const;
export type HatStyle = (typeof HAT_STYLES)[number];

export const MASK_STYLES = ["cowl", "webbed", "merc", "visor", "robot", "winged"] as const;
export type MaskStyle = (typeof MASK_STYLES)[number];

export const EXTRAS = [
  "scar",
  "eyepatch",
  "cigarette",
  "pipe",
  "freckles",
  "facepaint",
  "nosescar",
  "greytemples",
  "chingrooves",
  "warpaint",
  "pointyears",
  "headband",
  "blush",
] as const;
export type Extra = (typeof EXTRAS)[number];

export const FX_STYLES = ["laser", "glow", "glint", "smoke", "wink", "laugh", "powerup"] as const;
export type FxStyle = (typeof FX_STYLES)[number];

export interface PortraitSpec {
  /** The face colour: skin, or under a mask the skin that shows through it. */
  readonly skin: string;
  readonly expression?: Expression;
  readonly hair?: string;
  readonly hairStyle?: HairStyle;
  readonly eyes?: string;
  readonly beard?: BeardStyle;
  readonly beardColor?: string;
  readonly mouth?: MouthStyle;
  readonly glasses?: GlassesStyle;
  readonly glassesColor?: string;
  readonly hat?: HatStyle;
  readonly hatColor?: string;
  readonly hatBand?: string;
  readonly mask?: MaskStyle;
  readonly maskColor?: string;
  readonly maskAccent?: string;
  readonly accent?: string;
  readonly extras?: ReadonlyArray<Extra>;
  /** The character's signature move, played now and then when the face is animated. */
  readonly fx?: FxStyle;
  readonly fxColor?: string;
  /**
   * Hand-drawn pixels for anything the parts don't cover (a police cap, a scar, a badge):
   * 24 rows of 24 characters over the face, each a `palette` key or `.` to leave the face be.
   */
  readonly pixels?: ReadonlyArray<string>;
  /** Up to 4 overlay grids, drawn like `pixels`, played in turn as the signature move instead of `fx`. */
  readonly fxFrames?: ReadonlyArray<ReadonlyArray<string>>;
  /** One character to "#rrggbb" for `pixels` and `fxFrames`. */
  readonly palette?: Readonly<Record<string, string>>;
}

export const MAX_FX_FRAMES = 4;

export type PortraitGrid = ReadonlyArray<string | null>;

const N = PORTRAIT_SIZE;
const INK = "#141418";
const WHITE = "#f6f4ee";

function parseHex(hex: string): [number, number, number] {
  const number = Number.parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return Number.isNaN(number) ? [128, 128, 128] : [number >> 16, (number >> 8) & 255, number & 255];
}

function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const channel = (x: number, y: number) =>
    Math.round(x + (y - x) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}
const dark = (color: string, t: number) => mix(color, "#000000", t);
const light = (color: string, t: number) => mix(color, "#ffffff", t);

type Point = readonly [number, number];

class Canvas {
  readonly pixels: Array<string | null> = Array.from({ length: N * N }, () => null);
  /** While set, pixels outside it are dropped: face parts stay on the head's shape. */
  clip: ((x: number, y: number) => boolean) | null = null;
  set(x: number, y: number, color: string) {
    if (this.clip && !this.clip(x, y)) return;
    if (x >= 0 && x < N && y >= 0 && y < N) this.pixels[y * N + x] = color;
  }
  get(x: number, y: number) {
    return x >= 0 && x < N && y >= 0 && y < N ? this.pixels[y * N + x]! : null;
  }
  rect(x0: number, y0: number, x1: number, y1: number, color: string) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, color);
  }
  each(test: (x: number, y: number) => boolean, color: (x: number, y: number) => string | null) {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        if (!test(x, y)) continue;
        const fill = color(x, y);
        if (fill) this.set(x, y, fill);
      }
  }
  points(points: ReadonlyArray<Point>, color: string) {
    for (const [x, y] of points) this.set(x, y, color);
  }
  /** Draws the points and their reflection across the face's centre line. */
  mirror(points: ReadonlyArray<Point>, color: string, right = color) {
    for (const [x, y] of points) {
      this.set(x, y, color);
      this.set(N - 1 - x, y, right);
    }
  }
}

/**
 * A face style is the head every character is drawn on: 24 rows of 24 characters, where `f` is
 * face, `e` ear, `n` neck and `.` empty. Features keep their places (eyes on rows 11-12, mouth
 * around row 17), so any shape that covers those works.
 */
export interface FaceShape {
  readonly id: string;
  readonly name: string;
  readonly rows: ReadonlyArray<string>;
}

const shapeRows = (span: (y: number) => readonly [number, number] | null) =>
  Array.from({ length: N }, (_, y) => {
    const range = span(y);
    return Array.from({ length: N }, (_, x) =>
      range && x >= range[0] && x <= range[1] ? "f" : ".",
    ).join("");
  });

const BOXED_SHAPE: FaceShape = {
  id: "boxed",
  name: "Boxed",
  rows: shapeRows((y) => (y === 4 || y === 21 ? [3, 20] : y > 4 && y < 21 ? [2, 21] : null)),
};

const ROUNDED_SPANS: Record<number, readonly [number, number]> = {
  3: [8, 15],
  4: [6, 17],
  5: [5, 18],
  6: [4, 19],
  16: [4, 19],
  17: [4, 19],
  18: [5, 18],
  19: [6, 17],
  20: [8, 15],
};
const ROUNDED_SHAPE: FaceShape = {
  id: "rounded",
  name: "Rounded",
  rows: shapeRows((y) => ROUNDED_SPANS[y] ?? (y >= 7 && y <= 15 ? [3, 20] : null)).map((row, y) => {
    const cells = [...row];
    if (y >= 10 && y <= 13) cells[1] = cells[2] = cells[21] = cells[22] = "e";
    if (y === 10 || y === 13) cells[1] = cells[22] = ".";
    if (y >= 21) for (let x = 9; x <= 14; x++) cells[x] = "n";
    return cells.join("");
  }),
};

export const FACE_SHAPES: ReadonlyArray<FaceShape> = [BOXED_SHAPE, ROUNDED_SHAPE];

/** A face style by id, among the built-in ones and the user's own; unknown ids draw boxed. */
export function faceShape(id: string | undefined, custom: ReadonlyArray<FaceShape> = []) {
  return [...FACE_SHAPES, ...custom].find((shape) => shape.id === id) ?? BOXED_SHAPE;
}

const faceOnlyCache = new WeakMap<FaceShape, FaceShape>();
/** The style without its neck, for small slots where only the face should show. */
export function faceOnly(shape: FaceShape): FaceShape {
  if (!shape.rows.some((row) => row.includes("n"))) return shape;
  const cached = faceOnlyCache.get(shape);
  if (cached) return cached;
  const trimmed = { ...shape, rows: shape.rows.map((row) => row.replaceAll("n", ".")) };
  faceOnlyCache.set(shape, trimmed);
  return trimmed;
}

interface Head {
  readonly cell: (x: number, y: number) => string;
  readonly top: number;
  readonly bottom: number;
  readonly neck: boolean;
  /** The face's left and right edge on a row; rows above the head narrow like a crown. */
  readonly span: (y: number) => readonly [number, number] | null;
}

function headOf(shape: FaceShape): Head {
  const cell = (x: number, y: number) => shape.rows[y]?.[x] ?? ".";
  const spans = Array.from({ length: N }, (_, y) => {
    const xs = [...(shape.rows[y] ?? "")].flatMap((c, x) => (c === "f" ? [x] : []));
    return xs.length > 0 ? ([Math.min(...xs), Math.max(...xs)] as const) : null;
  });
  const top = spans.findIndex(Boolean);
  const bottom = spans.findLastIndex(Boolean);
  return {
    cell,
    top: top < 0 ? 4 : top,
    neck: shape.rows.some((row) => row.includes("n")),
    bottom: bottom < 0 ? 21 : bottom,
    span: (y) => {
      if (spans[y]) return spans[y];
      const first = spans[top];
      if (y < top && first) {
        const inset = top - y;
        return first[1] - first[0] > inset * 2 ? [first[0] + inset, first[1] - inset] : null;
      }
      return null;
    },
  };
}

// The head being drawn. Drawing is synchronous, so drawPortraitLayers sets it for one call.
let head = headOf(BOXED_SHAPE);
const LEFT = 2;
const RIGHT = 21;
const inFace = (x: number, y: number) => head.cell(x, y) === "f";
/** Where face parts may land: the head, plus anything above it (hats, horns, cowl ears). */
const onHead = (x: number, y: number) => y < head.top || head.cell(x, y) !== ".";

const LEFT_EYE: ReadonlyArray<Point> = [
  [6, 11],
  [7, 11],
  [8, 11],
  [6, 12],
  [7, 12],
  [8, 12],
];

function faceColor(spec: PortraitSpec) {
  return spec.mask && spec.maskColor ? spec.maskColor : spec.skin;
}

function drawFace(canvas: Canvas, spec: PortraitSpec) {
  const face = faceColor(spec);
  canvas.each(inFace, (x, y) => {
    if (y <= head.top + 1) return light(face, 0.16);
    if (y >= head.bottom - 1) return dark(face, 0.16);
    if (x === head.span(y)?.[1]) return dark(face, 0.1);
    return face;
  });
  canvas.each(
    (x, y) => head.cell(x, y) === "e",
    (x) => (x > N / 2 ? dark(face, 0.18) : dark(face, 0.06)),
  );
  canvas.each(
    (x, y) => head.cell(x, y) === "n",
    (_x, y) => (y === head.bottom + 1 ? dark(spec.skin, 0.32) : dark(spec.skin, 0.18)),
  );
  if (spec.extras?.includes("pointyears")) {
    canvas.mirror(
      [
        [0, 7],
        [0, 8],
        [1, 8],
        [0, 9],
        [1, 9],
        [1, 10],
        [1, 11],
      ],
      spec.skin,
      dark(spec.skin, 0.1),
    );
    canvas.mirror(
      [
        [1, 9],
        [1, 10],
      ],
      dark(spec.skin, 0.25),
    );
  }
}

function drawEyes(canvas: Canvas, spec: PortraitSpec) {
  const pupil = spec.eyes ?? INK;
  canvas.mirror(LEFT_EYE, WHITE);
  canvas.mirror(
    [
      [8, 11],
      [8, 12],
    ],
    pupil,
  );
  if (spec.eyes) canvas.mirror([[8, 12]], dark(spec.eyes, 0.45));
  canvas.mirror(
    [
      [6, 10],
      [7, 10],
      [8, 10],
    ],
    INK,
  );
  const brows: Record<Expression, ReadonlyArray<Point>> = {
    calm: [
      [5, 8],
      [6, 8],
      [7, 8],
      [8, 8],
    ],
    angry: [
      [4, 7],
      [5, 7],
      [5, 8],
      [6, 8],
      [7, 8],
      [7, 9],
      [8, 9],
      [9, 9],
      [9, 10],
    ],
    smug: [
      [5, 8],
      [6, 8],
      [7, 8],
      [8, 9],
      [9, 9],
    ],
    happy: [
      [5, 8],
      [6, 7],
      [7, 7],
      [8, 7],
      [9, 8],
    ],
    sad: [
      [5, 9],
      [6, 9],
      [7, 8],
      [8, 8],
      [9, 7],
    ],
    sly: [
      [5, 8],
      [6, 8],
      [7, 8],
      [8, 8],
    ],
  };
  const expression = spec.expression ?? "calm";
  const brow = brows[expression];
  canvas.points(brow, INK);
  // A smug or sly face raises its right brow.
  const right: ReadonlyArray<Point> =
    expression === "smug" || expression === "sly"
      ? [
          [5, 7],
          [6, 6],
          [7, 6],
          [8, 7],
        ]
      : brow;
  canvas.points(
    right.map(([x, y]) => [N - 1 - x, y] as const),
    INK,
  );
}

function drawMouth(canvas: Canvas, spec: PortraitSpec) {
  switch (spec.mouth ?? "flat") {
    case "flat":
      canvas.rect(9, 17, 14, 17, INK);
      break;
    case "smile":
      canvas.rect(9, 17, 14, 17, INK);
      canvas.points(
        [
          [8, 16],
          [15, 16],
        ],
        INK,
      );
      break;
    case "smirk":
      canvas.rect(9, 17, 14, 17, INK);
      canvas.points(
        [
          [15, 16],
          [16, 15],
        ],
        INK,
      );
      break;
    case "frown":
      canvas.rect(9, 16, 14, 16, INK);
      canvas.points(
        [
          [8, 17],
          [15, 17],
        ],
        INK,
      );
      break;
    case "grin":
      canvas.rect(8, 15, 15, 18, INK);
      canvas.rect(9, 16, 14, 17, WHITE);
      canvas.points(
        [
          [11, 17],
          [12, 16],
        ],
        "#b8b8bc",
      );
      break;
    case "wide":
      canvas.rect(6, 17, 17, 17, "#c4232f");
      canvas.points(
        [
          [5, 16],
          [18, 16],
          [4, 15],
          [19, 15],
        ],
        "#c4232f",
      );
      canvas.rect(8, 18, 15, 18, dark("#c4232f", 0.35));
      break;
  }
}

function drawBeard(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.beard) return;
  const color = spec.beardColor ?? spec.hair ?? "#3a2a22";
  const fill = spec.beard === "stubble" ? mix(spec.skin, color, 0.5) : color;
  const shade = dark(fill, 0.18);
  const paint = (x: number) => (x >= 19 ? shade : fill);
  const free = (x: number, y: number) => {
    const pixel = canvas.get(x, y);
    return pixel !== INK && pixel !== WHITE && pixel !== "#b8b8bc";
  };
  switch (spec.beard) {
    case "full":
    case "stubble":
      canvas.each(
        (x, y) =>
          inFace(x, y) &&
          free(x, y) &&
          ((y >= 13 && (x <= 5 || x >= 18)) || y >= 18 || (y === 15 && x >= 8 && x <= 15)),
        paint,
      );
      if (spec.beard === "full") canvas.rect(5, 22, 18, 22, shade);
      break;
    case "goatee":
      canvas.rect(8, 15, 15, 15, fill);
      canvas.points(
        [
          [7, 16],
          [16, 16],
        ],
        fill,
      );
      canvas.each((x, y) => y >= 18 && y <= head.bottom && x >= 9 && x <= 14 && free(x, y), paint);
      canvas.rect(9, 22, 14, 22, shade);
      break;
    case "anchor":
      canvas.rect(8, 15, 15, 15, fill);
      canvas.points(
        [
          [7, 16],
          [16, 16],
          [8, 19],
          [9, 19],
          [14, 19],
          [15, 19],
        ],
        fill,
      );
      canvas.rect(10, 19, 13, 21, fill);
      canvas.rect(11, 22, 12, 22, shade);
      break;
    case "mustache":
      canvas.rect(8, 15, 15, 15, fill);
      canvas.points(
        [
          [7, 16],
          [16, 16],
        ],
        fill,
      );
      break;
  }
}

function drawHair(canvas: Canvas, spec: PortraitSpec) {
  const style = spec.hairStyle;
  if (!style) return;
  const hair = spec.hair ?? "#2a2220";
  const hi = light(hair, 0.22);
  const lo = dark(hair, 0.25);
  const tone = (x: number, y: number) => (x >= 19 ? lo : (x + y) % 6 === 0 ? hi : hair);
  const cap = (top = 3, bottom = 6) => {
    const shift = head.top - 4;
    canvas.each((x, y) => {
      const span = head.span(y - shift);
      return y >= top + shift && y <= bottom && span !== null && x >= span[0] && x <= span[1];
    }, tone);
    for (let y = bottom + 1; y <= 9; y++) {
      const span = head.span(y);
      if (!span) continue;
      canvas.rect(span[0], y, span[0] + 1, y, hair);
      canvas.rect(span[1] - 1, y, span[1], y, lo);
    }
  };
  switch (style) {
    case "short":
      cap();
      break;
    case "slick":
      cap();
      canvas.each(
        (x, y) => y >= 3 && y <= 6 && (x - y) % 4 === 0 && x > 3 && x < 19,
        () => hi,
      );
      break;
    case "sidepart":
      cap();
      canvas.rect(6, 3, 6, 5, lo);
      canvas.rect(7, 7, 12, 7, hair);
      canvas.points([[8, 8]], hair);
      break;
    case "combover":
      cap(4, 6);
      canvas.each(
        (x, y) => y >= 4 && y <= 6 && x > 4 && x < 19 && y % 2 === 0,
        () => hi,
      );
      canvas.rect(5, 4, 5, 6, light(spec.skin, 0.1));
      break;
    case "messy":
      cap();
      canvas.points(
        [
          [4, 2],
          [6, 1],
          [7, 2],
          [10, 1],
          [11, 2],
          [14, 1],
          [15, 2],
          [18, 2],
          [19, 2],
        ],
        hair,
      );
      canvas.points(
        [
          [5, 7],
          [8, 7],
          [9, 8],
          [13, 7],
          [16, 7],
          [17, 8],
        ],
        hair,
      );
      break;
    case "long":
    case "ponytail":
    case "braids":
      cap();
      if (style === "long") {
        canvas.rect(0, 5, 2, 20, hair);
        canvas.rect(21, 5, 23, 20, lo);
        canvas.rect(3, 7, 3, 12, hair);
        canvas.rect(20, 7, 20, 12, lo);
      } else if (style === "ponytail") {
        canvas.rect(22, 5, 23, 15, lo);
        canvas.rect(22, 16, 23, 17, dark(lo, 0.2));
      } else {
        for (let y = 7; y <= 22; y++) {
          const shade = y % 2 === 0 ? hair : lo;
          canvas.rect(0, y, 1, y, shade);
          canvas.rect(22, y, 23, y, shade);
        }
        canvas.rect(0, 21, 1, 22, "#5ad1e6");
        canvas.rect(22, 21, 23, 22, "#5ad1e6");
      }
      break;
    case "bob":
      cap(2, 7);
      canvas.rect(0, 5, 3, 17, hair);
      canvas.rect(20, 5, 23, 17, lo);
      canvas.rect(4, 8, 19, 8, hair);
      break;
    case "anime":
      cap(2, 6);
      canvas.points(
        [
          [4, 7],
          [5, 7],
          [5, 8],
          [8, 7],
          [9, 7],
          [9, 8],
          [9, 9],
          [12, 7],
          [13, 7],
          [13, 8],
          [16, 7],
          [17, 7],
          [17, 8],
          [19, 7],
        ],
        hair,
      );
      canvas.rect(LEFT, 7, LEFT + 1, 12, hair);
      canvas.rect(RIGHT - 1, 7, RIGHT, 12, lo);
      break;
    case "spiky": {
      cap(3, 6);
      const spikes: ReadonlyArray<readonly [number, number, number]> = [
        [3, 0, 2],
        [7, 0, 2],
        [12, 0, 2],
        [16, 0, 2],
        [20, 1, 2],
        [0, 4, 2],
        [23, 4, 2],
      ];
      for (const [tipX, tipY, half] of spikes) {
        for (let y = tipY; y <= 4; y++) {
          const spread = Math.round(((y - tipY) / Math.max(1, 4 - tipY)) * half);
          canvas.rect(tipX - spread, y, tipX + spread, y, tipX > 12 ? lo : hair);
        }
      }
      canvas.points(
        [
          [5, 7],
          [5, 8],
          [9, 7],
          [10, 7],
          [10, 8],
          [14, 7],
          [17, 7],
          [17, 8],
        ],
        hair,
      );
      canvas.rect(0, 5, 1, 9, hair);
      canvas.rect(22, 5, 23, 9, lo);
      break;
    }
    case "undercut":
      cap(2, 5);
      canvas.rect(LEFT, 6, LEFT + 1, 9, mix(spec.skin, hair, 0.45));
      canvas.rect(RIGHT - 1, 6, RIGHT, 9, mix(spec.skin, hair, 0.55));
      break;
    case "buzz":
      canvas.each(
        (x, y) => inFace(x, y) && y <= 6,
        (x, y) => ((x + y) % 2 === 0 ? mix(spec.skin, hair, 0.85) : mix(spec.skin, hair, 0.65)),
      );
      break;
    case "balding":
      canvas.rect(LEFT, 6, LEFT + 1, 10, hair);
      canvas.rect(RIGHT - 1, 6, RIGHT, 10, lo);
      canvas.points(
        [
          [5, 5],
          [6, 5],
          [5, 6],
        ],
        light(spec.skin, 0.35),
      );
      break;
    case "bald":
      canvas.points(
        [
          [5, 5],
          [6, 5],
          [5, 6],
        ],
        light(spec.skin, 0.35),
      );
      break;
    case "wisps":
      canvas.points(
        [
          [5, 2],
          [6, 3],
          [9, 2],
          [10, 3],
          [14, 3],
          [15, 2],
          [18, 3],
        ],
        hair,
      );
      break;
  }
}

function drawGlasses(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.glasses) return;
  const frame = spec.glassesColor ?? INK;
  const tone = spec.glasses === "rimless" ? mix(frame, spec.skin, 0.3) : frame;
  switch (spec.glasses) {
    case "round":
    case "thick":
    case "rimless":
      for (const x0 of [5, 14]) {
        canvas.rect(x0, 10, x0 + 4, 10, tone);
        canvas.rect(x0, 13, x0 + 4, 13, tone);
        if (spec.glasses !== "rimless") {
          canvas.rect(x0, 10, x0, 13, tone);
          canvas.rect(x0 + 4, 10, x0 + 4, 13, tone);
        }
        if (spec.glasses === "thick") canvas.rect(x0, 9, x0 + 4, 9, tone);
      }
      canvas.rect(10, 11, 13, 11, tone);
      canvas.points(
        [
          [3, 11],
          [4, 11],
          [19, 11],
          [20, 11],
        ],
        tone,
      );
      break;
    case "shades":
      for (const x0 of [5, 14]) {
        canvas.rect(x0, 10, x0 + 4, 13, frame);
        canvas.points([[x0 + 1, 11]], light(frame, 0.45));
      }
      canvas.rect(10, 10, 13, 10, frame);
      break;
    case "huge":
      for (const x0 of [4, 13]) {
        canvas.rect(x0, 9, x0 + 6, 14, frame);
        canvas.rect(x0 + 1, 10, x0 + 5, 13, WHITE);
        canvas.rect(x0 + 3, 11, x0 + 3, 12, spec.eyes ?? INK);
      }
      break;
  }
}

/** Masks paint over the face after the eyes, keeping the shared square. */
function drawMask(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.mask) return;
  const color = spec.maskColor ?? "#2a2a36";
  const accent = spec.maskAccent ?? WHITE;
  const lo = dark(color, 0.25);
  switch (spec.mask) {
    case "cowl":
      canvas.each(
        (x, y) => inFace(x, y) && y >= 15 && x >= 6 && x <= 17,
        (_x, y) => (y >= head.bottom - 1 ? dark(spec.skin, 0.15) : spec.skin),
      );
      canvas.rect(6, 15, 17, 15, dark(spec.skin, 0.2));
      canvas.mirror(
        [
          [3, 0],
          [3, 1],
          [4, 1],
          [3, 2],
          [4, 2],
          [5, 2],
          [3, 3],
          [4, 3],
          [5, 3],
          [6, 3],
        ],
        color,
        lo,
      );
      canvas.mirror(
        [
          [6, 11],
          [7, 11],
          [8, 11],
        ],
        WHITE,
      );
      canvas.mirror(
        [
          [6, 12],
          [7, 12],
          [8, 12],
        ],
        color,
      );
      break;
    case "webbed":
      canvas.each(
        (x, y) => {
          if (!inFace(x, y)) return false;
          const dx = x - 11.5;
          const dy = y - 11;
          const ring = Math.hypot(dx, dy);
          const angle = Math.atan2(dy, dx) / (Math.PI / 4);
          return (
            Math.abs(ring - 7.5) < 0.5 ||
            (ring > 1 && Math.abs(angle - Math.round(angle)) * ring < 0.42)
          );
        },
        () => accent,
      );
      canvas.mirror(
        [
          [4, 9],
          [5, 9],
          [6, 9],
          [4, 10],
          [7, 10],
          [8, 10],
          [9, 10],
          [4, 11],
          [9, 11],
          [4, 12],
          [9, 12],
          [5, 13],
          [6, 13],
          [7, 13],
          [8, 13],
          [9, 13],
        ],
        INK,
      );
      canvas.mirror(
        [
          [5, 10],
          [6, 10],
          [5, 11],
          [6, 11],
          [7, 11],
          [8, 11],
          [5, 12],
          [6, 12],
          [7, 12],
          [8, 12],
        ],
        WHITE,
      );
      break;
    case "merc":
      canvas.mirror(
        [
          [4, 9],
          [5, 9],
          [6, 9],
          [7, 9],
          [8, 9],
          [3, 10],
          [4, 10],
          [5, 10],
          [9, 10],
          [3, 11],
          [9, 11],
          [3, 12],
          [9, 12],
          [3, 13],
          [4, 13],
          [8, 13],
          [9, 13],
          [4, 14],
          [5, 14],
          [6, 14],
          [7, 14],
          [8, 14],
        ],
        INK,
      );
      canvas.rect(11, head.top, 12, head.bottom, lo);
      break;
    case "visor":
      canvas.rect(3, 9, 20, 14, accent);
      canvas.rect(3, 9, 20, 9, dark(color, 0.35));
      canvas.rect(3, 14, 20, 14, dark(accent, 0.3));
      canvas.rect(15, 10, 20, 13, dark(accent, 0.12));
      canvas.points(
        [
          [4, 10],
          [5, 10],
          [4, 11],
        ],
        light(accent, 0.6),
      );
      canvas.rect(8, 16, 15, 19, dark(color, 0.2));
      canvas.points(
        [
          [9, 17],
          [11, 17],
          [12, 17],
          [14, 17],
        ],
        dark(color, 0.45),
      );
      break;
    case "robot":
      canvas.rect(5, 15, 18, 20, "#b8bcc6");
      for (let x = 7; x <= 16; x += 2) canvas.rect(x, 16, x, 19, "#7a7e88");
      canvas.rect(5, 9, 9, 13, "#c8ccd4");
      canvas.rect(14, 9, 18, 13, "#c8ccd4");
      canvas.rect(6, 11, 8, 11, accent);
      canvas.rect(15, 11, 17, 11, accent);
      canvas.rect(11, 1, 12, 8, "#c8ccd4");
      canvas.mirror(
        [
          [2, 0],
          [2, 1],
          [2, 2],
          [2, 3],
          [3, 2],
          [3, 3],
        ],
        color,
        lo,
      );
      break;
    case "winged":
      canvas.each(
        (x, y) => inFace(x, y) && y >= 14,
        (_x, y) => (y >= head.bottom - 1 ? dark(spec.skin, 0.15) : spec.skin),
      );
      canvas.mirror(
        [
          [1, 5],
          [0, 6],
          [1, 6],
          [0, 7],
          [1, 7],
          [1, 8],
        ],
        accent,
        dark(accent, 0.15),
      );
      break;
  }
}

function drawHat(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.hat) return;
  const color = spec.hatColor ?? "#2a2a33";
  const band = spec.hatBand ?? dark(color, 0.45);
  const lo = dark(color, 0.25);
  const hi = light(color, 0.15);
  const tone = (x: number) => (x >= 17 ? lo : x <= 6 ? hi : color);
  switch (spec.hat) {
    case "porkpie":
      canvas.each((x, y) => y <= 3 && x >= 5 && x <= 18, tone);
      canvas.rect(5, 3, 18, 3, band);
      canvas.rect(1, 4, 22, 4, color);
      canvas.rect(2, 5, 21, 5, lo);
      break;
    case "fedora":
      canvas.each((x, y) => y <= 3 && x >= 5 && x <= 18 && !(y === 0 && x > 9 && x < 14), tone);
      canvas.rect(5, 3, 18, 3, band);
      canvas.rect(0, 4, 23, 4, color);
      canvas.rect(1, 5, 22, 5, lo);
      break;
    case "cowboy":
      canvas.each((x, y) => y <= 3 && x >= 6 && x <= 17 && !(y === 0 && x > 9 && x < 14), tone);
      canvas.rect(6, 3, 17, 3, band);
      canvas.rect(0, 4, 23, 4, color);
      canvas.rect(2, 5, 21, 5, lo);
      canvas.points(
        [
          [0, 3],
          [23, 3],
        ],
        color,
      );
      break;
    case "flatcap":
      canvas.each(
        (x, y) => y >= 1 && y <= 5 && x >= LEFT && x <= RIGHT && !(y === 1 && (x <= 4 || x >= 19)),
        (x, y) => ((x + y) % 3 === 0 ? hi : tone(x)),
      );
      canvas.rect(3, 6, 20, 6, lo);
      canvas.rect(4, 7, 19, 7, dark(color, 0.5));
      break;
    case "deerstalker":
      canvas.each(
        (x, y) => y <= 5 && x >= LEFT && x <= RIGHT && !(y === 0 && (x <= 5 || x >= 18)),
        (x, y) =>
          (x + y) % 3 === 0 ? dark(color, 0.35) : (x - y) % 3 === 0 ? light(color, 0.2) : color,
      );
      canvas.rect(0, 6, 3, 11, color);
      canvas.rect(20, 6, 23, 11, lo);
      canvas.rect(6, 6, 17, 6, lo);
      canvas.rect(11, 0, 12, 0, band);
      break;
    case "cap":
      canvas.each(
        (x, y) => y >= 1 && y <= 5 && x >= LEFT && x <= RIGHT && !(y === 1 && (x <= 5 || x >= 18)),
        tone,
      );
      canvas.rect(1, 6, 20, 6, dark(color, 0.4));
      canvas.rect(11, 1, 12, 1, band);
      break;
    case "beanie":
      canvas.each(
        (x, y) => y <= 5 && x >= LEFT && x <= RIGHT && !(y === 0 && (x <= 6 || x >= 17)),
        (x, y) => (x % 2 === 0 && y < 4 ? dark(color, 0.1) : tone(x)),
      );
      canvas.rect(LEFT, 5, RIGHT, 6, band);
      break;
  }
}

function drawExtras(canvas: Canvas, spec: PortraitSpec) {
  const skin = spec.skin;
  const onFace = (x: number, y: number) => {
    const pixel = canvas.get(x, y);
    return inFace(x, y) && pixel !== WHITE && pixel !== INK && pixel !== spec.eyes;
  };
  for (const extra of spec.extras ?? []) {
    switch (extra) {
      case "scar":
        canvas.points(
          [
            [6, 7],
            [6, 8],
            [6, 9],
            [7, 13],
            [7, 14],
          ],
          mix(skin, "#8a2a2a", 0.6),
        );
        break;
      case "eyepatch":
        canvas.rect(5, 10, 9, 13, INK);
        canvas.points(
          [
            [3, 9],
            [4, 9],
            [10, 9],
            [11, 8],
            [12, 7],
            [13, 6],
            [14, 5],
          ],
          INK,
        );
        break;
      case "cigarette":
        canvas.rect(15, 17, 18, 17, WHITE);
        canvas.points([[19, 17]], "#f0802a");
        break;
      case "pipe":
        canvas.rect(15, 17, 17, 17, "#3a2412");
        canvas.rect(17, 15, 19, 18, "#6a4424");
        canvas.rect(17, 15, 19, 15, "#2a1a0e");
        break;
      case "freckles":
        canvas.points(
          [
            [4, 14],
            [6, 14],
            [17, 14],
            [19, 14],
            [5, 15],
            [18, 15],
          ],
          mix(skin, "#8a4a2a", 0.45),
        );
        break;
      case "blush":
        canvas.mirror(
          [
            [4, 14],
            [5, 14],
          ],
          mix(skin, "#f2667f", 0.45),
        );
        break;
      case "facepaint":
        canvas.each(
          (x, y) =>
            ((x >= 4 && x <= 10) || (x >= 13 && x <= 19)) && y >= 9 && y <= 14 && onFace(x, y),
          (x, y) => ((x + y) % 3 === 0 ? "#2a2238" : "#4a3a5a"),
        );
        break;
      case "nosescar":
        canvas.points(
          [
            [8, 13],
            [9, 14],
            [10, 14],
            [11, 15],
            [12, 15],
          ],
          mix(skin, "#8a2a2a", 0.55),
        );
        break;
      case "greytemples":
        canvas.rect(LEFT, 5, LEFT + 1, 9, "#c8c8cc");
        canvas.rect(RIGHT - 1, 5, RIGHT, 9, "#a8a8ac");
        break;
      case "chingrooves":
        canvas.points(
          [
            [9, 19],
            [14, 19],
            [10, 20],
            [13, 20],
          ],
          dark(skin, 0.35),
        );
        break;
      case "warpaint":
        canvas.each(
          (x, y) => x >= 6 && x <= 8 && y <= 16 && onFace(x, y),
          (x) => (x === 8 ? "#8e1520" : "#c4232f"),
        );
        break;
      case "headband":
        canvas.rect(LEFT, 6, RIGHT, 7, spec.accent ?? "#c4232f");
        break;
      case "pointyears":
        break;
    }
  }
}

/** A bold dark outline around everything, like an emoticon sticker. */
function outline(canvas: Canvas) {
  const source = [...canvas.pixels];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (source[y * N + x]) continue;
      const touches = [
        [x, y - 1],
        [x - 1, y],
        [x + 1, y],
        [x, y + 1],
      ].some(([nx, ny]) => nx! >= 0 && nx! < N && ny! >= 0 && ny! < N && source[ny! * N + nx!]);
      if (touches) canvas.set(x, y, INK);
    }
}

function drawPortrait(spec: PortraitSpec): PortraitGrid {
  const canvas = new Canvas();
  drawFace(canvas, spec);
  drawEyes(canvas, spec);
  const mouthShows = !spec.mask || spec.mask === "cowl" || spec.mask === "winged";
  canvas.clip = onHead;
  drawMask(canvas, spec);
  if (mouthShows) drawMouth(canvas, spec);
  // A beard may hang below a chin with no neck under it.
  canvas.clip = (x, y) => y < head.top || inFace(x, y) || (y > head.bottom && !head.neck);
  drawBeard(canvas, spec);
  canvas.clip = null;
  if (!spec.mask) drawHair(canvas, spec);
  drawGlasses(canvas, spec);
  drawHat(canvas, spec);
  drawExtras(canvas, spec);
  if (spec.pixels) paint(canvas, spec.pixels, spec.palette);
  outline(canvas);
  return canvas.pixels;
}

/** Lays a hand-drawn grid over the canvas; unknown characters and `.` leave the pixel alone. */
function paint(canvas: Canvas, rows: ReadonlyArray<string>, palette: PortraitSpec["palette"]) {
  rows.forEach((row, y) => {
    [...row].forEach((key, x) => {
      const fill = palette?.[key];
      if (fill) canvas.set(x, y, fill);
    });
  });
}

export interface PortraitRun {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly fill: string;
}

/** Same-colour pixels in a row merge into one rect, so a face is a couple of hundred nodes. */
export function portraitRuns(grid: PortraitGrid): ReadonlyArray<PortraitRun> {
  const runs: PortraitRun[] = [];
  for (let y = 0; y < N; y++) {
    let x = 0;
    while (x < N) {
      const fill = grid[y * N + x];
      if (!fill) {
        x++;
        continue;
      }
      let end = x + 1;
      while (end < N && grid[y * N + end] === fill) end++;
      runs.push({ x, y, width: end - x, fill });
      x = end;
    }
  }
  return runs;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Reads a face someone (often Claude) wrote into an agent file, keeping only parts VZN knows,
 * so a typo drops one part instead of the whole face.
 */
export function parsePortraitSpec(json: string | undefined): PortraitSpec | undefined {
  if (!json) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const color = (key: string) => {
    const field = raw[key];
    return typeof field === "string" && HEX.test(field) ? field : undefined;
  };
  const oneOf = <T extends string>(key: string, options: ReadonlyArray<T>) => {
    const field = raw[key];
    return typeof field === "string" && (options as ReadonlyArray<string>).includes(field)
      ? (field as T)
      : undefined;
  };
  const skin = color("skin");
  if (!skin) return undefined;
  const palette: Record<string, string> = {};
  if (raw.palette && typeof raw.palette === "object" && !Array.isArray(raw.palette)) {
    for (const [key, value] of Object.entries(raw.palette)) {
      if ([...key].length === 1 && key !== "." && typeof value === "string" && HEX.test(value)) {
        palette[key] = value;
      }
    }
  }
  const grid = (value: unknown) =>
    Array.isArray(value) && value.length > 0 && value.every((row) => typeof row === "string")
      ? value.slice(0, N).map((row: string) => [...row].slice(0, N).join(""))
      : undefined;
  const hasPalette = Object.keys(palette).length > 0;
  const pixels = hasPalette ? grid(raw.pixels) : undefined;
  const fxFrames =
    hasPalette && Array.isArray(raw.fxFrames)
      ? raw.fxFrames.slice(0, MAX_FX_FRAMES).flatMap((frame) => {
          const rows = grid(frame);
          return rows ? [rows] : [];
        })
      : [];
  const extras = Array.isArray(raw.extras)
    ? raw.extras.filter((extra): extra is Extra =>
        (EXTRAS as ReadonlyArray<unknown>).includes(extra),
      )
    : [];
  const spec: Record<string, unknown> = {
    skin,
    expression: oneOf("expression", EXPRESSIONS),
    hair: color("hair"),
    hairStyle: oneOf("hairStyle", HAIR_STYLES),
    eyes: color("eyes"),
    beard: oneOf("beard", BEARD_STYLES),
    beardColor: color("beardColor"),
    mouth: oneOf("mouth", MOUTH_STYLES),
    glasses: oneOf("glasses", GLASSES_STYLES),
    glassesColor: color("glassesColor"),
    hat: oneOf("hat", HAT_STYLES),
    hatColor: color("hatColor"),
    hatBand: color("hatBand"),
    mask: oneOf("mask", MASK_STYLES),
    maskColor: color("maskColor"),
    maskAccent: color("maskAccent"),
    accent: color("accent"),
    extras: extras.length > 0 ? extras : undefined,
    fx: oneOf("fx", FX_STYLES),
    fxColor: color("fxColor"),
    pixels,
    fxFrames: fxFrames.length > 0 ? fxFrames : undefined,
    palette: hasPalette && (pixels || fxFrames.length > 0) ? palette : undefined,
  };
  for (const key of Object.keys(spec)) if (spec[key] === undefined) delete spec[key];
  return spec as unknown as PortraitSpec;
}

export interface PortraitLayers {
  readonly base: PortraitGrid;
  /** Closed eyes, flashed now and then. */
  readonly blink: PortraitGrid;
  readonly fx?: { readonly style: FxStyle; readonly grid: PortraitGrid };
  /** A hand-drawn signature move, frame by frame; it replaces `fx`. */
  readonly frames?: ReadonlyArray<PortraitGrid>;
}

/** The pixels that read as eyes: whites, irises, and a robot's lights. */
function eyePixels(base: PortraitGrid, spec: PortraitSpec) {
  const eyes: Point[] = [];
  const lights = new Set([WHITE, spec.eyes ?? INK]);
  if (spec.mask === "robot") lights.add(spec.maskAccent ?? WHITE);
  if (spec.eyes) lights.add(dark(spec.eyes, 0.45));
  for (let y = 10; y <= 13; y++)
    for (let x = 4; x <= 19; x++) {
      const pixel = base[y * N + x];
      if (!pixel || !lights.has(pixel)) continue;
      // Ink only counts as an eye between whites, never a brow or a frame.
      if (pixel === INK && base[y * N + x - 1] !== WHITE && base[y * N + x + 1] !== WHITE) continue;
      eyes.push([x, y]);
    }
  return eyes;
}

function closedLid(spec: PortraitSpec) {
  return dark(faceColor(spec), 0.12);
}

function drawFx(style: FxStyle, spec: PortraitSpec, base: PortraitGrid): PortraitGrid {
  const canvas = new Canvas();
  const eyes = eyePixels(base, spec);
  const glow = spec.fxColor ?? "#ff2d2d";
  const shut = (x: number, y: number) => canvas.set(x, y, y >= 12 ? INK : closedLid(spec));
  switch (style) {
    case "laser":
    case "glow":
      for (const [x, y] of eyes) {
        for (const [dx, dy] of [
          [0, -1],
          [0, 1],
          [-1, 0],
          [1, 0],
        ] as const) {
          const under = base[(y + dy) * N + x + dx];
          if (under && under !== WHITE && dx === 0)
            canvas.set(x + dx, y + dy, mix(under, glow, 0.35));
        }
      }
      for (const [x, y] of eyes)
        canvas.set(x, y, style === "laser" && base[y * N + x] !== WHITE ? "#fff2ea" : glow);
      if (style === "laser") {
        // Two parallel beams fired off to the right, the left eye's crossing the face.
        for (const [startX, startY] of [
          [9, 11],
          [17, 11],
        ] as const) {
          for (let x = startX; x < N; x++) {
            const y = startY + Math.floor((x - startX) * 0.75);
            canvas.set(x, y, "#fff2ea");
            canvas.set(x, y + 1, glow);
            canvas.set(x, y - 1, dark(glow, 0.1));
          }
        }
      }
      break;
    case "wink":
      for (const [x, y] of eyes) if (x >= 12) shut(x, y);
      break;
    case "glint": {
      const [cx, cy] = spec.mask === "visor" ? [6, 10] : [6, 11];
      canvas.set(cx, cy, "#ffffff");
      canvas.points(
        [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ],
        "#fff6c8",
      );
      canvas.set(cx + 9, cy, "#ffffff");
      break;
    }
    case "smoke": {
      const pipe = spec.extras?.includes("pipe");
      const puffs: ReadonlyArray<Point> = pipe
        ? [
            [18, 13],
            [19, 12],
            [18, 11],
            [19, 9],
            [20, 8],
            [20, 6],
          ]
        : [
            [20, 15],
            [21, 14],
            [20, 13],
            [21, 11],
            [22, 10],
            [22, 8],
          ];
      puffs.forEach(([x, y], index) => {
        canvas.set(x, y, index % 2 === 0 ? "#e8e8ee" : "#c8c8d0");
        if (index >= 2) canvas.set(x + 1, y, "#d8d8de");
      });
      break;
    }
    case "laugh": {
      const wide = spec.mouth === "wide";
      const [x0, x1] = wide ? [6, 17] : [8, 15];
      canvas.rect(x0, 15, x1, 19, INK);
      canvas.rect(x0 + 1, 16, x1 - 1, 16, WHITE);
      canvas.rect(x0 + 1, 17, x1 - 1, 18, "#5a1820");
      canvas.rect(x0 + 3, 18, x1 - 3, 18, "#c4505a");
      for (const [x, y] of eyes) shut(x, y);
      break;
    }
    case "powerup": {
      const gold = spec.fxColor ?? "#f5d040";
      const plain = new Canvas();
      drawHair(plain, spec);
      const golden = new Canvas();
      drawHair(golden, { ...spec, hair: gold });
      for (let index = 0; index < N * N; index++) {
        const hair = plain.pixels[index];
        const goldPixel = golden.pixels[index];
        if (hair && goldPixel && base[index] === hair) canvas.pixels[index] = goldPixel;
      }
      for (const [x, y] of eyes) if (base[y * N + x] !== WHITE) canvas.set(x, y, "#2ec4a0");
      break;
    }
  }
  return canvas.pixels;
}

/** The face plus the frames its animation flashes in: a blink and a signature move. */
export function drawPortraitLayers(
  spec: PortraitSpec,
  shape: FaceShape = BOXED_SHAPE,
): PortraitLayers {
  head = headOf(shape);
  const base = drawPortrait(spec);
  const blink = new Canvas();
  if (spec.glasses !== "shades" && spec.mask !== "visor") {
    for (const [x, y] of eyePixels(base, spec)) blink.set(x, y, y >= 12 ? INK : closedLid(spec));
  }
  if (spec.fxFrames) {
    const frames = spec.fxFrames.map((rows) => {
      const frame = new Canvas();
      paint(frame, rows, spec.palette);
      return frame.pixels;
    });
    return { base, blink: blink.pixels, frames };
  }
  return {
    base,
    blink: blink.pixels,
    ...(spec.fx ? { fx: { style: spec.fx, grid: drawFx(spec.fx, spec, base) } } : {}),
  };
}

/** The expressions a portrait can wear over its face; the others keep the plain face. */
export const PORTRAIT_MOODS = ["focused", "patient", "sweating", "smug", "asleep"] as const;
export type PortraitMood = (typeof PORTRAIT_MOODS)[number];

const SWEAT = "#7cc8ff";
const SWEAT_SHINE = "#e6f6ff";
const ZZZ = "#c8c8d0";
const SPARK = "#c6f432";

/**
 * A mood drawn over a finished face: narrowed eyes while focused, "…" while waiting, a sweat
 * drop after a failed run, a wink and a spark after a ship, and shut eyes with a "z" asleep.
 */
export function drawMoodLayer(mood: PortraitMood, spec: PortraitSpec, base: PortraitGrid) {
  const canvas = new Canvas();
  // Shades and visors hide the eyes, so only the marks around the face change there.
  const eyes = spec.glasses === "shades" || spec.mask === "visor" ? [] : eyePixels(base, spec);
  const shut = (x: number, y: number) => canvas.set(x, y, y >= 12 ? INK : closedLid(spec));
  switch (mood) {
    case "focused": {
      const top = Math.min(...eyes.map(([, y]) => y));
      for (const [x, y] of eyes) if (y === top) canvas.set(x, y, closedLid(spec));
      break;
    }
    case "patient":
      canvas.points(
        [
          [17, 2],
          [19, 2],
          [21, 2],
        ],
        ZZZ,
      );
      break;
    case "sweating":
      canvas.points(
        [
          [20, 4],
          [20, 5],
          [19, 6],
          [20, 6],
          [21, 6],
          [19, 7],
          [20, 7],
          [21, 7],
          [20, 8],
        ],
        SWEAT,
      );
      canvas.set(19, 6, SWEAT_SHINE);
      break;
    case "smug":
      for (const [x, y] of eyes) if (x >= 12) shut(x, y);
      canvas.points(
        [
          [20, 1],
          [19, 2],
          [20, 2],
          [21, 2],
          [20, 3],
        ],
        SPARK,
      );
      break;
    case "asleep":
      for (const [x, y] of eyes) shut(x, y);
      canvas.points(
        [
          [18, 1],
          [19, 1],
          [20, 1],
          [19, 2],
          [18, 3],
          [19, 3],
          [20, 3],
        ],
        ZZZ,
      );
      break;
  }
  return canvas.pixels;
}
