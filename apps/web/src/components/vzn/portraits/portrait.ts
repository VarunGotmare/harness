/**
 * Character portraits: 32×32 pixel art drawn from a small spec of parts (hair, beard, hat,
 * mask, outfit…), so a new face is a few lines of data and Claude can design one too.
 */

export const PORTRAIT_SIZE = 32;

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

export const OUTFIT_STYLES = [
  "suit",
  "tux",
  "shirt",
  "tee",
  "hoodie",
  "armor",
  "gi",
  "cloak",
  "hero",
  "flannel",
  "tank",
  "waistcoat",
  "robe",
  "jacket",
  "stripes",
] as const;
export type OutfitStyle = (typeof OUTFIT_STYLES)[number];

export const EXTRAS = [
  "scar",
  "eyepatch",
  "cigarette",
  "pipe",
  "reactor",
  "rose",
  "freckles",
  "facepaint",
  "nosescar",
  "greytemples",
  "chingrooves",
  "amulet",
  "warpaint",
  "pointyears",
  "headband",
] as const;
export type Extra = (typeof EXTRAS)[number];

export const HEAD_SHAPES = ["normal", "wide", "narrow"] as const;
export type HeadShape = (typeof HEAD_SHAPES)[number];

export interface PortraitSpec {
  readonly skin: string;
  readonly head?: HeadShape;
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
  readonly outfit: OutfitStyle;
  readonly outfitColor: string;
  readonly shirtColor?: string;
  readonly accent?: string;
  readonly extras?: ReadonlyArray<Extra>;
}

export type PortraitGrid = ReadonlyArray<string | null>;

const N = PORTRAIT_SIZE;

function parseHex(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value.padEnd(6, "0").slice(0, 6);
  const number = Number.parseInt(full, 16);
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

class Canvas {
  readonly pixels: Array<string | null> = Array.from({ length: N * N }, () => null);
  set(x: number, y: number, color: string) {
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
  points(points: ReadonlyArray<readonly [number, number]>, color: string) {
    for (const [x, y] of points) this.set(x, y, color);
  }
  mirror(points: ReadonlyArray<readonly [number, number]>, color: string) {
    for (const [x, y] of points) {
      this.set(x, y, color);
      this.set(31 - x, y, color);
    }
  }
}

// Half-widths of the head per row; the face is centred between columns 15 and 16.
const HEAD_ROWS: Record<HeadShape, Record<number, number>> = {
  normal: {
    5: 3,
    6: 5,
    7: 6,
    8: 7,
    9: 7,
    10: 7,
    11: 7,
    12: 7,
    13: 7,
    14: 7,
    15: 7,
    16: 7,
    17: 7,
    18: 6,
    19: 6,
    20: 5,
    21: 4,
    22: 3,
  },
  wide: {
    5: 3,
    6: 5,
    7: 6,
    8: 7,
    9: 7,
    10: 7,
    11: 7,
    12: 7,
    13: 7,
    14: 7,
    15: 7,
    16: 7,
    17: 7,
    18: 7,
    19: 7,
    20: 7,
    21: 6,
    22: 5,
    23: 3,
  },
  narrow: {
    5: 3,
    6: 4,
    7: 5,
    8: 6,
    9: 6,
    10: 6,
    11: 6,
    12: 6,
    13: 6,
    14: 6,
    15: 6,
    16: 6,
    17: 6,
    18: 6,
    19: 5,
    20: 5,
    21: 4,
    22: 3,
  },
};

const halfWidth = (shape: HeadShape, y: number) => HEAD_ROWS[shape][y] ?? 0;
const inHead = (shape: HeadShape, x: number, y: number) => {
  const w = halfWidth(shape, y);
  return w > 0 && x >= 16 - w && x <= 15 + w;
};
const chinRow = (shape: HeadShape) => (shape === "wide" ? 23 : 22);
const inEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

function drawOutfit(canvas: Canvas, spec: PortraitSpec) {
  const base = spec.outfitColor;
  const shirt = spec.shirtColor ?? "#f2f0ea";
  const accent = spec.accent ?? dark(base, 0.4);
  const widths: Record<number, number> = {
    24: 6,
    25: 9,
    26: 12,
    27: 13,
    28: 14,
    29: 15,
    30: 15,
    31: 15,
  };
  const inBody = (x: number, y: number) => {
    const w = widths[y] ?? 0;
    return w > 0 && x >= 16 - w && x <= 15 + w;
  };
  canvas.each(inBody, (x, y) =>
    x >= 25 || (y >= 29 && x >= 22) ? dark(base, 0.22) : x <= 4 ? light(base, 0.08) : base,
  );
  const vee = (x: number, y: number, slope: number) => Math.abs(x - 15.5) <= (y - 23.5) * slope;
  switch (spec.outfit) {
    case "suit":
    case "tux":
    case "waistcoat": {
      canvas.each(
        (x, y) => inBody(x, y) && vee(x, y, 0.75),
        () => shirt,
      );
      canvas.each(
        (x, y) => inBody(x, y) && !vee(x, y, 0.75) && vee(x, y, 1.15),
        () => dark(base, 0.3),
      );
      if (spec.outfit === "suit") {
        canvas.rect(15, 25, 16, 25, dark(accent, 0.15));
        canvas.rect(15, 26, 16, 31, accent);
        canvas.points(
          [
            [15, 31],
            [16, 30],
          ],
          dark(accent, 0.25),
        );
      } else if (spec.outfit === "tux") {
        canvas.rect(13, 25, 18, 25, accent);
        canvas.rect(15, 25, 16, 25, dark(accent, 0.3));
        canvas.points(
          [
            [13, 26],
            [18, 26],
          ],
          accent,
        );
      }
      break;
    }
    case "shirt":
    case "jacket": {
      canvas.points(
        [
          [12, 24],
          [13, 25],
          [19, 24],
          [18, 25],
          [12, 25],
          [19, 25],
        ],
        spec.outfit === "jacket" ? shirt : light(base, 0.25),
      );
      if (spec.outfit === "jacket") {
        canvas.each(
          (x, y) => inBody(x, y) && vee(x, y, 0.6),
          () => shirt,
        );
        canvas.each(
          (x, y) => inBody(x, y) && !vee(x, y, 0.6) && vee(x, y, 0.9),
          () => dark(base, 0.25),
        );
      }
      break;
    }
    case "tee":
      canvas.points(
        [
          [12, 24],
          [13, 25],
          [14, 25],
          [17, 25],
          [18, 25],
          [19, 24],
        ],
        dark(base, 0.3),
      );
      break;
    case "hoodie":
      canvas.each(
        (x, y) => y >= 22 && y <= 25 && (x === 10 || x === 11 || x === 20 || x === 21),
        () => dark(base, 0.15),
      );
      canvas.points(
        [
          [13, 26],
          [13, 27],
          [13, 28],
          [18, 26],
          [18, 27],
          [18, 28],
        ],
        light(base, 0.5),
      );
      break;
    case "armor":
      canvas.each(
        (x, y) => inEllipse(x, y, 5, 27.5, 5, 3.5) || inEllipse(x, y, 26, 27.5, 5, 3.5),
        (x) => (x >= 26 ? dark(accent, 0.2) : accent),
      );
      canvas.each(
        (x, y) => y >= 25 && Math.abs(x - y + 12) <= 1 && x > 8 && x < 24,
        () => dark(accent, 0.35),
      );
      break;
    case "gi":
      canvas.each(
        (x, y) => inBody(x, y) && vee(x, y, 0.7),
        () => shirt,
      );
      canvas.each(
        (x, y) => inBody(x, y) && !vee(x, y, 0.7) && vee(x, y, 0.95),
        () => dark(base, 0.18),
      );
      break;
    case "robe":
      canvas.each(
        (x, y) => inBody(x, y) && vee(x, y, 0.5),
        () => dark(base, 0.35),
      );
      canvas.each(
        (x, y) => inBody(x, y) && !vee(x, y, 0.5) && vee(x, y, 0.8),
        () => light(base, 0.15),
      );
      break;
    case "cloak":
      canvas.each(
        (x, y) =>
          y >= 18 &&
          y <= 25 &&
          ((x >= 6 && x <= 9 - Math.max(0, y - 22)) || (x <= 25 && x >= 22 + Math.max(0, y - 22))),
        (x) => (x > 16 ? dark(accent, 0.25) : accent),
      );
      canvas.each(
        (x, y) => inBody(x, y) && (x <= 5 || x >= 26),
        (x) => (x > 16 ? dark(accent, 0.25) : accent),
      );
      break;
    case "hero":
      canvas.each(
        (x, y) => inBody(x, y) && (x <= 3 || x >= 28),
        (x) => (x > 16 ? dark(accent, 0.25) : accent),
      );
      canvas.each(
        (x, y) => y >= 25 && y <= 27 && ((x >= 6 && x <= 11) || (x >= 20 && x <= 25)),
        (x, y) => (y === 27 || x === 25 ? dark("#e6b23a", 0.2) : "#e6b23a"),
      );
      canvas.rect(14, 24, 17, 25, dark(base, 0.25));
      break;
    case "flannel":
      canvas.each(
        (x, y) => inBody(x, y) && (x % 4 === 0 || y % 4 === 0),
        (x, y) => (x % 4 === 0 && y % 4 === 0 ? dark(accent, 0.2) : accent),
      );
      canvas.points(
        [
          [13, 24],
          [14, 25],
          [18, 24],
          [17, 25],
        ],
        dark(base, 0.4),
      );
      break;
    case "tank":
      if (spec.accent) {
        canvas.each(
          (x, y) => y >= 25 && x >= 4 && x <= 27 && Math.abs(x - 10 - (y - 25)) <= 0,
          () => spec.accent!,
        );
      }
      break;
    case "stripes":
      canvas.each(
        (x, y) => inBody(x, y) && y >= 29 && x % 2 === 0,
        () => accent,
      );
      canvas.each(
        (x, y) => inBody(x, y) && y === 27 && x >= 13 && x <= 18,
        () => shirt,
      );
      canvas.points(
        [
          [15, 26],
          [16, 26],
          [15, 28],
          [16, 28],
        ],
        shirt,
      );
      break;
  }
}

function drawHead(canvas: Canvas, spec: PortraitSpec, shape: HeadShape) {
  const skin = spec.skin;
  const shade = dark(skin, 0.16);
  const deep = dark(skin, 0.3);
  const chin = chinRow(shape);
  // Neck, in the head's shadow.
  canvas.rect(13, chin - 1, 18, 25, shade);
  canvas.rect(13, chin, 18, chin, deep);
  canvas.each(
    (x, y) => inHead(shape, x, y),
    (x, y) => {
      const w = halfWidth(shape, y);
      if (x >= 15 + w - 1 || y >= chin) return shade;
      if (x === 16 - w + 1 && y >= 8 && y <= 12) return light(skin, 0.12);
      return skin;
    },
  );
  const ears = spec.extras?.includes("pointyears");
  if (ears) {
    canvas.each(
      (x, y) =>
        y >= 11 &&
        y <= 16 &&
        ((x >= 2 && x <= 8 && y - 11 >= (8 - x) * 0.45 - 0.5 && y - 11 <= 5 - (8 - x) * 0.35) ||
          (x >= 23 && x <= 29 && y - 11 >= (x - 23) * 0.45 - 0.5 && y - 11 <= 5 - (x - 23) * 0.35)),
      (x, y) => ((y === 13 || y === 14) && x > 3 && x < 28 ? deep : x > 16 ? shade : skin),
    );
  } else {
    const left = 16 - halfWidth(shape, 14) - 1;
    const right = 15 + halfWidth(shape, 14) + 1;
    canvas.rect(left, 13, left, 16, skin);
    canvas.rect(right, 13, right, 16, shade);
    canvas.points(
      [
        [left, 14],
        [left, 15],
      ],
      deep,
    );
    canvas.points(
      [
        [right, 14],
        [right, 15],
      ],
      dark(skin, 0.38),
    );
  }
}

function drawFace(canvas: Canvas, spec: PortraitSpec) {
  const skin = spec.skin;
  const shade = dark(skin, 0.16);
  const deep = dark(skin, 0.32);
  const brow = spec.hair && spec.hairStyle !== "bald" ? dark(spec.hair, 0.15) : dark(skin, 0.4);
  const iris = spec.eyes ?? "#3a2a22";
  // Brows.
  canvas.rect(10, 11, 12, 11, brow);
  canvas.rect(19, 11, 21, 11, brow);
  // Eyes: lash line, then white–iris–white.
  canvas.rect(10, 13, 12, 13, dark(skin, 0.5));
  canvas.rect(19, 13, 21, 13, dark(skin, 0.5));
  canvas.points(
    [
      [10, 14],
      [12, 14],
      [19, 14],
      [21, 14],
    ],
    "#f4f2ee",
  );
  canvas.points(
    [
      [11, 14],
      [20, 14],
    ],
    iris,
  );
  canvas.points(
    [
      [11, 15],
      [20, 15],
    ],
    shade,
  );
  // Nose.
  canvas.points(
    [
      [16, 15],
      [16, 16],
      [16, 17],
    ],
    shade,
  );
  canvas.points(
    [
      [15, 18],
      [17, 18],
    ],
    deep,
  );
  // Mouth.
  const lip = mix(skin, "#8a2a2a", 0.45);
  const line = mix(skin, "#4a1a1a", 0.6);
  switch (spec.mouth ?? "flat") {
    case "flat":
      canvas.rect(14, 20, 17, 20, line);
      canvas.rect(15, 21, 16, 21, lip);
      break;
    case "smile":
      canvas.rect(14, 20, 17, 20, line);
      canvas.points(
        [
          [13, 19],
          [18, 19],
        ],
        line,
      );
      canvas.rect(15, 21, 16, 21, lip);
      break;
    case "smirk":
      canvas.rect(14, 20, 17, 20, line);
      canvas.points([[18, 19]], line);
      canvas.rect(15, 21, 16, 21, lip);
      break;
    case "grin":
      canvas.rect(13, 19, 18, 19, line);
      canvas.rect(13, 20, 18, 20, "#f4f2ee");
      canvas.points(
        [
          [12, 19],
          [19, 19],
          [13, 21],
          [18, 21],
        ],
        line,
      );
      canvas.rect(14, 21, 17, 21, line);
      break;
    case "frown":
      canvas.rect(14, 20, 17, 20, line);
      canvas.points(
        [
          [13, 21],
          [18, 21],
        ],
        line,
      );
      break;
    case "wide":
      canvas.rect(11, 20, 20, 20, "#c4232f");
      canvas.points(
        [
          [10, 19],
          [21, 19],
          [9, 18],
          [22, 18],
        ],
        "#c4232f",
      );
      canvas.rect(13, 21, 18, 21, dark("#c4232f", 0.3));
      break;
  }
}

function drawBeard(canvas: Canvas, spec: PortraitSpec, shape: HeadShape) {
  if (!spec.beard) return;
  const color = spec.beardColor ?? spec.hair ?? "#3a2a22";
  const fill = spec.beard === "stubble" ? mix(spec.skin, color, 0.45) : color;
  const shadeFill = dark(fill, 0.18);
  const chin = chinRow(shape);
  const isMouth = (x: number, y: number) => y >= 20 && y <= 21 && x >= 14 && x <= 17;
  const paint = (x: number) => (x >= 20 ? shadeFill : fill);
  switch (spec.beard) {
    case "full":
    case "stubble":
      canvas.each(
        (x, y) =>
          inHead(shape, x, y) &&
          !isMouth(x, y) &&
          ((y >= 17 && (x <= 11 || x >= 20)) ||
            y >= 19 ||
            (y === 18 && x >= 12 && x <= 19 && !(x === 15 || x === 17))),
        paint,
      );
      if (spec.beard === "full") canvas.rect(12, chin + 1, 19, chin + 1, shadeFill);
      canvas.rect(14, 20, 17, 20, dark(spec.skin, 0.45));
      break;
    case "goatee":
      canvas.rect(13, 19, 18, 19, fill);
      canvas.points(
        [
          [13, 20],
          [18, 20],
        ],
        fill,
      );
      canvas.each(
        (x, y) =>
          y >= 21 && y <= chin + 1 && x >= 13 && x <= 18 && inHead(shape, x, Math.min(y, chin)),
        paint,
      );
      break;
    case "anchor":
      canvas.rect(13, 19, 18, 19, fill);
      canvas.points(
        [
          [13, 20],
          [18, 20],
        ],
        fill,
      );
      canvas.rect(15, 21, 16, chin + 1, fill);
      canvas.points(
        [
          [12, 21],
          [13, 21],
          [19, 21],
          [18, 21],
          [13, 22],
          [14, 22],
          [17, 22],
          [18, 22],
        ],
        fill,
      );
      break;
    case "mustache":
      canvas.rect(13, 19, 18, 19, fill);
      canvas.points(
        [
          [13, 20],
          [18, 20],
        ],
        fill,
      );
      break;
  }
}

function drawHairBack(canvas: Canvas, spec: PortraitSpec) {
  const hair = spec.hair ?? "#2a2220";
  const back = dark(hair, 0.25);
  switch (spec.hairStyle) {
    case "long":
      canvas.rect(7, 9, 24, 26, back);
      canvas.rect(6, 12, 7, 27, back);
      canvas.rect(24, 12, 25, 27, dark(back, 0.15));
      break;
    case "braids":
      for (let y = 12; y <= 28; y++) {
        const tone = y % 2 === 0 ? hair : back;
        canvas.rect(6, y, 7, y, tone);
        canvas.rect(24, y, 25, y, tone);
      }
      canvas.rect(5, 28, 8, 29, "#5ad1e6");
      canvas.rect(23, 28, 26, 29, "#5ad1e6");
      break;
    case "ponytail":
      canvas.rect(23, 9, 25, 12, back);
      canvas.rect(24, 13, 26, 24, back);
      canvas.rect(25, 25, 26, 27, dark(back, 0.2));
      break;
    case "bob":
      canvas.rect(6, 8, 25, 22, back);
      break;
  }
}

function drawHairFront(canvas: Canvas, spec: PortraitSpec, shape: HeadShape) {
  const style = spec.hairStyle;
  if (!style) return;
  const skin = spec.skin;
  const hair = spec.hair ?? "#2a2220";
  const hi = light(hair, 0.22);
  const lo = dark(hair, 0.22);
  const dome = (x: number, y: number, ry = 4.8, cy = 9.6) =>
    inEllipse(x, y, 15.5, cy, 8.2, ry) && y <= 10;
  const tone = (x: number, y: number) => (x >= 21 ? lo : (x + y) % 7 === 0 ? hi : hair);
  const sideburns = () => {
    canvas.rect(8, 10, 9, 13, hair);
    canvas.rect(22, 10, 23, 13, lo);
  };
  switch (style) {
    case "short":
    case "long":
    case "ponytail":
    case "braids":
      canvas.each(dome, tone);
      sideburns();
      if (style !== "short") {
        canvas.each(
          (x, y) =>
            y >= 10 &&
            y <= (style === "long" ? 22 : 16) &&
            (x === 8 || x === 23 || (y <= 12 && (x === 9 || x === 22))),
          (x) => (x > 16 ? lo : hair),
        );
        canvas.points(
          [
            [10, 10],
            [11, 10],
            [20, 10],
            [21, 10],
          ],
          hair,
        );
      }
      break;
    case "slick":
      canvas.each(
        (x, y) => dome(x, y, 4.6),
        (x, y) => (x >= 21 ? lo : (x - y) % 4 === 0 ? hi : hair),
      );
      sideburns();
      break;
    case "sidepart":
      canvas.each(dome, tone);
      sideburns();
      canvas.points(
        [
          [11, 6],
          [11, 7],
          [11, 8],
        ],
        lo,
      );
      canvas.rect(12, 10, 17, 10, hair);
      canvas.points(
        [
          [13, 11],
          [14, 11],
        ],
        hair,
      );
      break;
    case "combover":
      canvas.each(
        (x, y) => dome(x, y, 4.2, 10),
        (x, y) => (x >= 21 ? lo : y % 2 === 0 ? hi : hair),
      );
      sideburns();
      canvas.points(
        [
          [10, 7],
          [10, 8],
        ],
        light(skin, 0.1),
      );
      break;
    case "messy":
      canvas.each(dome, tone);
      sideburns();
      canvas.points(
        [
          [10, 4],
          [11, 3],
          [14, 4],
          [15, 3],
          [18, 4],
          [19, 3],
          [21, 5],
          [9, 5],
        ],
        hair,
      );
      canvas.points(
        [
          [11, 10],
          [12, 11],
          [14, 10],
          [15, 11],
          [18, 10],
          [19, 11],
          [20, 10],
        ],
        hair,
      );
      break;
    case "spiky":
      canvas.each(dome, tone);
      for (const [tipX, tipY, baseL, baseR] of [
        [6, 2, 8, 12],
        [11, 0, 9, 15],
        [16, 0, 13, 19],
        [21, 0, 17, 22],
        [26, 2, 20, 23],
        [3, 9, 7, 9],
        [28, 9, 22, 24],
      ] as const) {
        for (let y = tipY; y <= 9; y++) {
          const t = (y - tipY) / Math.max(1, 9 - tipY);
          const l = Math.round(tipX + (baseL - tipX) * t);
          const r = Math.round(tipX + (baseR - tipX) * t);
          canvas.rect(Math.min(l, r), y, Math.max(l, r), y, tipX > 16 ? lo : hair);
        }
      }
      canvas.points(
        [
          [10, 10],
          [10, 11],
          [11, 10],
          [13, 10],
          [13, 11],
          [13, 12],
          [17, 10],
          [17, 11],
          [20, 10],
          [21, 10],
          [21, 11],
        ],
        hair,
      );
      canvas.rect(7, 10, 9, 14, hair);
      canvas.rect(22, 10, 24, 14, lo);
      break;
    case "bob":
      canvas.each((x, y) => dome(x, y, 5.2, 9.8), tone);
      canvas.rect(7, 10, 9, 21, hair);
      canvas.rect(22, 10, 24, 21, lo);
      canvas.rect(10, 10, 21, 10, hair);
      canvas.rect(9, 11, 22, 11, hair);
      break;
    case "anime":
      canvas.each((x, y) => dome(x, y, 5.4, 10), tone);
      canvas.rect(8, 10, 9, 17, hair);
      canvas.rect(22, 10, 23, 17, lo);
      canvas.points(
        [
          [10, 10],
          [11, 10],
          [12, 10],
          [10, 11],
          [11, 11],
          [13, 10],
          [14, 10],
          [14, 11],
          [14, 12],
          [17, 10],
          [18, 10],
          [18, 11],
          [19, 10],
          [20, 10],
          [21, 10],
          [21, 11],
          [20, 11],
        ],
        hair,
      );
      break;
    case "buzz":
      canvas.each(
        (x, y) => dome(x, y, 4.2, 9.8) && inHead(shape, x, y),
        (x, y) => ((x + y) % 2 === 0 ? mix(skin, hair, 0.85) : mix(skin, hair, 0.7)),
      );
      break;
    case "undercut":
      canvas.each((x, y) => dome(x, y, 4.4, 9) && y <= 8, tone);
      canvas.each(
        (x, y) => inHead(shape, x, y) && y >= 8 && y <= 11 && (x <= 9 || x >= 22),
        () => mix(skin, hair, 0.5),
      );
      break;
    case "balding":
      canvas.each(
        (x, y) => inHead(shape, x, y) && y >= 9 && y <= 13 && (x <= 9 || x >= 22),
        (x) => (x > 16 ? lo : hair),
      );
      canvas.points(
        [
          [12, 7],
          [13, 7],
          [12, 8],
        ],
        light(skin, 0.18),
      );
      break;
    case "bald":
      canvas.points(
        [
          [12, 7],
          [13, 7],
          [12, 8],
          [11, 8],
        ],
        light(skin, 0.2),
      );
      break;
    case "wisps":
      canvas.points(
        [
          [12, 4],
          [13, 3],
          [15, 3],
          [18, 3],
          [19, 4],
          [9, 7],
          [8, 6],
          [22, 7],
          [23, 6],
        ],
        hair,
      );
      break;
  }
}

function drawGlasses(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.glasses) return;
  const frame = spec.glassesColor ?? "#1a1a20";
  switch (spec.glasses) {
    case "round":
    case "rimless":
    case "thick": {
      const tone = spec.glasses === "rimless" ? mix(frame, spec.skin, 0.35) : frame;
      for (const x0 of [9, 18]) {
        canvas.rect(x0, 12, x0 + 4, spec.glasses === "thick" ? 13 : 12, tone);
        canvas.rect(
          x0,
          15,
          x0 + 4,
          15,
          spec.glasses === "rimless" ? mix(frame, spec.skin, 0.7) : tone,
        );
        if (spec.glasses !== "rimless") {
          canvas.rect(x0, 12, x0, 15, tone);
          canvas.rect(x0 + 4, 12, x0 + 4, 15, tone);
        }
        if (spec.glasses === "thick") canvas.rect(x0 + 1, 13, x0 + 3, 13, dark(spec.skin, 0.5));
      }
      canvas.rect(14, 13, 17, 13, tone);
      canvas.points(
        [
          [8, 13],
          [23, 13],
        ],
        tone,
      );
      break;
    }
    case "shades":
      for (const x0 of [9, 18]) {
        canvas.rect(x0, 12, x0 + 4, 15, frame);
        canvas.points([[x0 + 1, 13]], light(frame, 0.4));
      }
      canvas.rect(14, 12, 17, 12, frame);
      canvas.points(
        [
          [8, 12],
          [23, 12],
        ],
        frame,
      );
      break;
    case "huge":
      for (const cx of [11.5, 19.5]) {
        canvas.each(
          (x, y) => inEllipse(x, y, cx, 14, 3.6, 3.2) && !inEllipse(x, y, cx, 14, 2.6, 2.2),
          () => frame,
        );
        canvas.each(
          (x, y) => inEllipse(x, y, cx, 14, 2.6, 2.2),
          (x, y) =>
            Math.abs(x - cx) < 1 && Math.abs(y - 14) < 1 ? (spec.eyes ?? "#2a2220") : "#f4f2ee",
        );
      }
      break;
  }
}

function drawMask(canvas: Canvas, spec: PortraitSpec, shape: HeadShape) {
  if (!spec.mask) return;
  const color = spec.maskColor ?? "#2a2a36";
  const accent = spec.maskAccent ?? "#f4f2ee";
  const lo = dark(color, 0.25);
  const hi = light(color, 0.12);
  const toned = (x: number) => (x >= 21 ? lo : x <= 10 ? hi : color);
  switch (spec.mask) {
    case "cowl": {
      canvas.each(
        (x, y) =>
          (inHead(shape, x, y) && y <= 17) ||
          (y >= 8 && y <= 25 && (x === 8 || x === 9 || x === 22 || x === 23)) ||
          (y >= 18 && y <= 24 && (x === 10 || x === 21)),
        toned,
      );
      canvas.rect(8, 13, 9, 16, color);
      for (const [x0, dir] of [
        [9, 1],
        [22, -1],
      ] as const) {
        for (let y = 1; y <= 7; y++) {
          const span = Math.floor((y - 1) / 2);
          canvas.rect(
            Math.min(x0, x0 + dir * span),
            y,
            Math.max(x0, x0 + dir * span),
            y,
            dir < 0 ? lo : color,
          );
        }
      }
      canvas.rect(10, 14, 12, 14, accent);
      canvas.rect(19, 14, 21, 14, accent);
      canvas.points(
        [
          [13, 13],
          [18, 13],
        ],
        dark(color, 0.4),
      );
      canvas.rect(13, 16, 18, 17, color);
      break;
    }
    case "webbed": {
      canvas.each((x, y) => inHead(shape, x, y), toned);
      canvas.rect(8, 13, 8, 16, color);
      canvas.rect(23, 13, 23, 16, lo);
      canvas.each(
        (x, y) => {
          if (!inHead(shape, x, y)) return false;
          const dx = x - 15.5;
          const dy = y - 12.5;
          const ring = Math.hypot(dx, dy * 1.15);
          const angle = Math.atan2(dy, dx) / (Math.PI / 4);
          return (
            Math.abs(ring - 4.5) < 0.5 ||
            Math.abs(ring - 8.2) < 0.5 ||
            (ring > 1.5 && Math.abs(angle - Math.round(angle)) * ring < 0.45)
          );
        },
        () => accent,
      );
      for (const [cx, side] of [
        [11.5, -1],
        [19.5, 1],
      ] as const) {
        canvas.each(
          (x, y) => inEllipse(x, y, cx, 14, 3.2, 2.4) && y - 14 >= -(x - cx) * side * 0.6 - 1.6,
          (x, y) =>
            inEllipse(x, y, cx, 14.2, 2.1, 1.3) && y - 14 >= -(x - cx) * side * 0.6 - 0.8
              ? "#f4f2ee"
              : "#141418",
        );
      }
      break;
    }
    case "merc": {
      canvas.each((x, y) => inHead(shape, x, y), toned);
      canvas.rect(8, 13, 8, 16, color);
      canvas.rect(23, 13, 23, 16, lo);
      for (const cx of [11.5, 19.5]) {
        canvas.each(
          (x, y) => inEllipse(x, y, cx, 13.5, 3.4, 2.8),
          (x, y) => (inEllipse(x, y, cx, 13.8, 1.8, 1) ? "#f4f2ee" : "#141418"),
        );
      }
      canvas.rect(15, 6, 16, 21, lo);
      break;
    }
    case "visor": {
      canvas.each(
        (x, y) => inEllipse(x, y, 15.5, 13.5, 9, 10.5) && y <= 24,
        (x, y) => (y >= 22 ? dark(color, 0.3) : toned(x)),
      );
      canvas.each(
        (x, y) => y >= 11 && y <= 17 && x >= 9 && x <= 22 && !(y === 17 && (x <= 10 || x >= 21)),
        (x, y) =>
          y <= 12 && x <= 12
            ? light(accent, 0.6)
            : y >= 16
              ? dark(accent, 0.25)
              : x >= 19
                ? dark(accent, 0.12)
                : accent,
      );
      canvas.rect(9, 10, 22, 10, dark(color, 0.35));
      canvas.rect(13, 19, 18, 21, dark(color, 0.18));
      canvas.points(
        [
          [14, 20],
          [16, 20],
          [17, 20],
        ],
        dark(color, 0.45),
      );
      break;
    }
    case "robot": {
      canvas.each(
        (x, y) => y >= 4 && y <= 23 && x >= 8 && x <= 23,
        (x, y) => {
          if (y >= 11 && x >= 10 && x <= 21) return y >= 17 ? "#a8adb8" : "#c8ccd4";
          return toned(x);
        },
      );
      canvas.rect(15, 4, 16, 10, "#c8ccd4");
      canvas.rect(6, 0, 7, 12, color);
      canvas.rect(24, 0, 25, 12, lo);
      canvas.rect(5, 0, 6, 2, hi);
      canvas.rect(25, 0, 26, 2, lo);
      canvas.rect(10, 13, 13, 13, accent);
      canvas.rect(18, 13, 21, 13, accent);
      canvas.points(
        [
          [10, 12],
          [21, 12],
        ],
        light(accent, 0.5),
      );
      for (let x = 12; x <= 19; x += 2) canvas.rect(x, 18, x, 21, "#7a7e88");
      canvas.rect(8, 22, 23, 23, dark(color, 0.2));
      break;
    }
    case "winged": {
      canvas.each(
        (x, y) => inHead(shape, x, y) && (y <= 12 || x <= 10 || x >= 21) && y <= 19,
        toned,
      );
      canvas.rect(8, 9, 8, 18, color);
      canvas.rect(23, 9, 23, 18, lo);
      canvas.points(
        [
          [13, 12],
          [12, 12],
          [18, 12],
          [19, 12],
        ],
        color,
      );
      for (const [x, y] of [
        [7, 9],
        [6, 9],
        [5, 10],
        [6, 10],
        [7, 10],
        [4, 11],
        [5, 11],
        [6, 11],
        [7, 11],
        [6, 12],
        [7, 12],
      ] as const) {
        canvas.set(x, y, accent);
        canvas.set(31 - x, y, dark(accent, 0.15));
      }
      canvas.rect(10, 13, 12, 13, color);
      canvas.rect(19, 13, 21, 13, color);
      break;
    }
  }
}

function drawHat(canvas: Canvas, spec: PortraitSpec) {
  if (!spec.hat) return;
  const color = spec.hatColor ?? "#2a2a33";
  const band = spec.hatBand ?? dark(color, 0.45);
  const lo = dark(color, 0.25);
  const hi = light(color, 0.15);
  const tone = (x: number) => (x >= 21 ? lo : x <= 10 ? hi : color);
  switch (spec.hat) {
    case "porkpie":
      canvas.each((x, y) => y >= 3 && y <= 7 && x >= 9 && x <= 22, tone);
      canvas.rect(10, 2, 21, 2, hi);
      canvas.rect(9, 7, 22, 8, band);
      canvas.rect(5, 9, 26, 9, color);
      canvas.rect(6, 10, 25, 10, lo);
      break;
    case "fedora":
      canvas.each(
        (x, y) => y >= 2 && y <= 8 && x >= 9 + Math.max(0, 4 - y) && x <= 22 - Math.max(0, 4 - y),
        tone,
      );
      canvas.rect(14, 2, 17, 3, lo);
      canvas.rect(9, 7, 22, 8, band);
      canvas.rect(4, 9, 27, 9, color);
      canvas.rect(5, 10, 26, 10, lo);
      canvas.points(
        [
          [3, 8],
          [28, 8],
        ],
        color,
      );
      break;
    case "cowboy":
      canvas.each(
        (x, y) => y >= 2 && y <= 8 && x >= 10 && x <= 21 && !(y === 2 && x >= 14 && x <= 17),
        tone,
      );
      canvas.rect(14, 3, 17, 3, lo);
      canvas.rect(10, 7, 21, 8, band);
      canvas.rect(3, 9, 28, 9, color);
      canvas.rect(5, 10, 26, 10, lo);
      canvas.points(
        [
          [2, 8],
          [1, 7],
          [29, 8],
          [30, 7],
          [3, 8],
          [28, 8],
        ],
        color,
      );
      break;
    case "flatcap":
      canvas.each(
        (x, y) => inEllipse(x, y, 15.5, 8.5, 8.6, 4.2) && y <= 9,
        (x, y) => ((x + y) % 3 === 0 ? hi : tone(x)),
      );
      canvas.rect(8, 9, 23, 9, color);
      canvas.rect(9, 10, 22, 10, lo);
      canvas.rect(10, 11, 21, 11, dark(color, 0.45));
      break;
    case "deerstalker":
      canvas.each(
        (x, y) => inEllipse(x, y, 15.5, 8.5, 8.5, 5) && y <= 9,
        (x, y) =>
          (x + y) % 4 === 0 ? dark(color, 0.35) : (x - y) % 4 === 0 ? light(color, 0.2) : color,
      );
      canvas.rect(10, 10, 21, 10, lo);
      canvas.rect(12, 11, 19, 11, dark(color, 0.4));
      canvas.rect(7, 9, 9, 15, color);
      canvas.rect(22, 9, 24, 15, lo);
      canvas.points(
        [
          [15, 3],
          [16, 3],
          [15, 2],
        ],
        band,
      );
      break;
    case "cap":
      canvas.each((x, y) => inEllipse(x, y, 15.5, 9, 8.4, 4.8) && y <= 9, tone);
      canvas.rect(8, 10, 23, 10, dark(color, 0.35));
      canvas.rect(6, 11, 24, 11, lo);
      canvas.points(
        [
          [15, 4],
          [16, 4],
        ],
        band,
      );
      break;
    case "beanie":
      canvas.each(
        (x, y) => inEllipse(x, y, 15.5, 9, 8.4, 5.6) && y <= 10,
        (x, y) => (x % 2 === 0 && y < 9 ? dark(color, 0.1) : tone(x)),
      );
      canvas.rect(8, 9, 23, 10, band);
      break;
  }
}

function drawExtras(canvas: Canvas, spec: PortraitSpec, shape: HeadShape) {
  const skin = spec.skin;
  for (const extra of spec.extras ?? []) {
    switch (extra) {
      case "scar":
        canvas.points(
          [
            [11, 10],
            [11, 12],
            [12, 15],
            [12, 16],
            [11, 17],
          ],
          mix(skin, "#8a2a2a", 0.55),
        );
        break;
      case "eyepatch":
        canvas.each(
          (x, y) => inEllipse(x, y, 11, 14, 2.4, 2),
          () => "#141418",
        );
        canvas.points(
          [
            [8, 12],
            [9, 11],
            [13, 12],
            [14, 11],
            [15, 10],
            [16, 9],
            [17, 8],
            [18, 7],
            [19, 6],
          ],
          "#141418",
        );
        canvas.points([[7, 12]], "#141418");
        break;
      case "cigarette":
        canvas.rect(18, 20, 21, 20, "#f4f2ee");
        canvas.points([[22, 20]], "#f0802a");
        canvas.points(
          [
            [23, 19],
            [23, 17],
            [24, 16],
          ],
          "#b8b8c0",
        );
        break;
      case "pipe":
        canvas.rect(18, 20, 21, 20, "#3a2412");
        canvas.rect(21, 18, 23, 21, "#5a3a20");
        canvas.rect(21, 18, 23, 18, "#2a1a0e");
        break;
      case "reactor":
        canvas.each(
          (x, y) => inEllipse(x, y, 15.5, 28.5, 2.2, 2.2),
          (x, y) => (inEllipse(x, y, 15.5, 28.5, 1, 1) ? "#e8fdff" : "#7fe8ff"),
        );
        break;
      case "rose":
        canvas.points(
          [
            [8, 27],
            [9, 27],
            [8, 28],
            [9, 28],
            [10, 27],
          ],
          "#d8323f",
        );
        canvas.points(
          [
            [9, 29],
            [10, 29],
          ],
          "#3a8a3a",
        );
        break;
      case "freckles":
        canvas.points(
          [
            [10, 16],
            [12, 17],
            [11, 17],
            [19, 17],
            [20, 16],
            [21, 17],
          ],
          mix(skin, "#8a4a2a", 0.4),
        );
        break;
      case "facepaint":
        canvas.each(
          (x, y) =>
            (inEllipse(x, y, 11, 14, 2.6, 2.4) || inEllipse(x, y, 20, 14, 2.6, 2.4)) &&
            canvas.get(x, y) !== "#f4f2ee",
          (x, y) => ((x + y) % 3 === 0 ? "#2a2238" : "#3a3048"),
        );
        canvas.points(
          [
            [10, 14],
            [12, 14],
            [19, 14],
            [21, 14],
          ],
          "#c8c8c0",
        );
        break;
      case "nosescar":
        canvas.points(
          [
            [13, 15],
            [14, 16],
            [15, 17],
            [17, 17],
            [18, 18],
            [19, 18],
          ],
          mix(skin, "#8a2a2a", 0.55),
        );
        break;
      case "greytemples":
        canvas.rect(8, 9, 9, 13, "#c8c8cc");
        canvas.rect(22, 9, 23, 13, "#a8a8ac");
        break;
      case "chingrooves":
        canvas.points(
          [
            [13, 20],
            [13, 21],
            [18, 20],
            [18, 21],
            [14, 22],
            [17, 22],
            [15, 23],
            [16, 23],
          ],
          dark(skin, 0.35),
        );
        canvas.points(
          [
            [11, 18],
            [12, 19],
            [20, 18],
            [19, 19],
          ],
          dark(skin, 0.3),
        );
        break;
      case "amulet":
        canvas.each(
          (x, y) => inEllipse(x, y, 15.5, 27.5, 1.8, 1.8),
          (x, y) => (inEllipse(x, y, 15.5, 27.5, 0.8, 0.8) ? "#3ecf8e" : "#e6b23a"),
        );
        break;
      case "warpaint":
        canvas.each(
          (x, y) =>
            inHead(shape, x, y) &&
            ((x >= 12 && x <= 13 && y <= 12) ||
              (x >= 11 && x <= 13 && y >= 12 && y <= 18) ||
              (x >= 12 && x <= 14 && y === 11)) &&
            canvas.get(x, y) !== "#f4f2ee",
          (x) => (x === 13 ? "#8e1520" : "#c4232f"),
        );
        canvas.rect(12, 5, 13, 8, "#c4232f");
        break;
      case "headband":
        canvas.rect(8, 9, 23, 10, spec.accent ?? "#c4232f");
        break;
      case "pointyears":
        break;
    }
  }
}

/** Adds a 1px outline in a darker tone of whatever it borders, like a sprite. */
function outline(canvas: Canvas) {
  const source = [...canvas.pixels];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (source[y * N + x]) continue;
      const neighbour = [
        [x, y - 1],
        [x - 1, y],
        [x + 1, y],
        [x, y + 1],
      ]
        .map(([nx, ny]) =>
          nx! >= 0 && nx! < N && ny! >= 0 && ny! < N ? source[ny! * N + nx!] : null,
        )
        .find(Boolean);
      if (neighbour) canvas.set(x, y, dark(neighbour, 0.62));
    }
}

export function drawPortrait(spec: PortraitSpec): PortraitGrid {
  const canvas = new Canvas();
  const shape = spec.head ?? "normal";
  drawHairBack(canvas, spec);
  drawOutfit(canvas, spec);
  drawHead(canvas, spec, shape);
  drawFace(canvas, spec);
  drawBeard(canvas, spec, shape);
  drawHairFront(canvas, spec, shape);
  drawGlasses(canvas, spec);
  drawMask(canvas, spec, shape);
  drawHat(canvas, spec);
  drawExtras(canvas, spec, shape);
  outline(canvas);
  return canvas.pixels;
}

export interface PortraitRun {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly fill: string;
}

/** Same-colour pixels in a row merge into one rect, so a portrait is a few hundred nodes. */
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
 * Reads a portrait someone (often Claude) wrote into an agent file, keeping only parts VZN
 * knows, so a typo drops one part instead of the whole face.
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
  const outfit = oneOf("outfit", OUTFIT_STYLES) ?? "tee";
  const outfitColor = color("outfitColor") ?? "#3a3a44";
  if (!skin) return undefined;
  const extras = Array.isArray(raw.extras)
    ? raw.extras.filter((extra): extra is Extra =>
        (EXTRAS as ReadonlyArray<unknown>).includes(extra),
      )
    : [];
  const spec: Record<string, unknown> = {
    skin,
    outfit,
    outfitColor,
    head: oneOf("head", HEAD_SHAPES),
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
    shirtColor: color("shirtColor"),
    accent: color("accent"),
    extras: extras.length > 0 ? extras : undefined,
  };
  for (const key of Object.keys(spec)) if (spec[key] === undefined) delete spec[key];
  return spec as unknown as PortraitSpec;
}
