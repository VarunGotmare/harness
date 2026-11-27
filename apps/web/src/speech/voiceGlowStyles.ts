import type { VoiceGlowSettings, VoiceGlowStyle } from "@t3tools/contracts";

export type VoiceGlowPreset = {
  readonly id: string;
  readonly name: string;
  readonly style: VoiceGlowStyle;
};

const base = {
  shape: "square",
  dotSize: 4,
  gap: 2,
  rows: 8,
  glow: 0.9,
  speed: 1,
  sensitivity: 1,
  layout: "center",
} as const satisfies Omit<VoiceGlowStyle, "colors">;

export const VOICE_GLOW_PRESETS: readonly VoiceGlowPreset[] = [
  {
    id: "aurora",
    name: "Aurora",
    style: { ...base, colors: ["#22d3ee", "#a78bfa", "#fb923c", "#f472b6"] },
  },
  { id: "theme", name: "App accent", style: { ...base, colors: "theme", shape: "round" } },
  {
    id: "ember",
    name: "Ember",
    style: { ...base, colors: ["#facc15", "#f97316", "#ef4444"], glow: 1.2, speed: 1.4 },
  },
  {
    id: "ocean",
    name: "Ocean",
    style: { ...base, colors: ["#0ea5e9", "#22d3ee", "#6366f1"], shape: "round", speed: 0.6 },
  },
  {
    id: "matrix",
    name: "Matrix",
    style: {
      ...base,
      colors: ["#16a34a", "#4ade80"],
      dotSize: 3,
      gap: 2,
      rows: 12,
      glow: 0.6,
      layout: "spread",
    },
  },
  {
    id: "mono",
    name: "Mono",
    style: { ...base, colors: ["#e5e5e5"], shape: "bar", dotSize: 3, gap: 3, glow: 0.3, speed: 0 },
  },
  {
    id: "neon",
    name: "Neon",
    style: { ...base, colors: ["#f0abfc", "#22d3ee"], shape: "bar", dotSize: 5, gap: 2, glow: 1.6 },
  },
];

const DEFAULT_VOICE_GLOW_STYLE = VOICE_GLOW_PRESETS[0]!.style;

export function findVoiceGlowTheme(settings: VoiceGlowSettings, id: string) {
  return (
    VOICE_GLOW_PRESETS.find((preset) => preset.id === id) ??
    settings.saved.find((theme) => theme.id === id)
  );
}

/** The look the composer draws: unsaved edits win over the chosen preset or saved theme. */
export function resolveVoiceGlowStyle(settings: VoiceGlowSettings): VoiceGlowStyle {
  return (
    settings.style ??
    findVoiceGlowTheme(settings, settings.active)?.style ??
    DEFAULT_VOICE_GLOW_STYLE
  );
}

/** Generated visualizer code for the active theme, if it has any. */
export function resolveVoiceGlowCode(settings: VoiceGlowSettings): string | null {
  const theme = settings.saved.find((saved) => saved.id === settings.active);
  return theme?.code ?? null;
}

export type Rgb = readonly [number, number, number];

function parseHexColor(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex([r, g, b]: Rgb) {
  return `#${[r, g, b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

function rotateHue([r, g, b]: Rgb, degrees: number): Rgb {
  // Rodrigues rotation around the grey axis keeps lightness close while shifting hue.
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const k = 1 / 3;
  const sq = Math.sqrt(k);
  const m = (a: number, b2: number, c: number) =>
    Math.max(0, Math.min(255, a * r + b2 * g + c * b));
  const d = cos + k * (1 - cos);
  const e = k * (1 - cos) - sq * sin;
  const f = k * (1 - cos) + sq * sin;
  return [m(d, e, f), m(f, d, e), m(e, f, d)];
}

/** The app accent, read from the live theme, spread into a short gradient. */
function themeGlowColors(element: Element | null): Rgb[] {
  const probe = element ?? document.documentElement;
  const context = document.createElement("canvas").getContext("2d");
  const raw = getComputedStyle(probe).getPropertyValue("--primary").trim();
  let accent: Rgb = [47, 111, 223];
  if (context && raw) {
    context.fillStyle = raw;
    accent = parseHexColor(String(context.fillStyle)) ?? accent;
  }
  return [rotateHue(accent, -35), accent, rotateHue(accent, 40)];
}

export function voiceGlowColors(style: VoiceGlowStyle, element: Element | null): Rgb[] {
  if (style.colors === "theme") return themeGlowColors(element);
  const colors = style.colors.map(parseHexColor).filter((color): color is Rgb => color !== null);
  return colors.length > 0 ? colors : [[34, 211, 238]];
}

/** CSS gradient for swatches in settings. */
export function voiceGlowSwatch(style: VoiceGlowStyle, element: Element | null) {
  const colors = voiceGlowColors(style, element).map(rgbToHex);
  return colors.length === 1 ? colors[0]! : `linear-gradient(90deg, ${colors.join(", ")})`;
}
