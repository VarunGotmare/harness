// Themes: a preset (surface colours) plus an accent, plus any token you override by hand.
import { api } from "./api";

export type Tokens = Record<string, string>;
export interface ThemePrefs { preset: string; accent: string; overrides: Tokens; motion: "full" | "reduced" }

export const PRESETS: { id: string; name: string; dark: boolean; t: Tokens }[] = [
  {
    id: "midnight", name: "Midnight", dark: true,
    t: { bg: "#0b0b0c", page: "#111112", card: "#161617", "card-2": "#1c1c1e", hover: "#202022", line: "#262628", "line-2": "#323235", text: "#ededed", sub: "#a1a1a6", mute: "#6e6e73", "primary-bg": "#f4f4f5", "primary-fg": "#0b0b0c" },
  },
  {
    id: "oled", name: "OLED", dark: true,
    t: { bg: "#000000", page: "#050505", card: "#0c0c0d", "card-2": "#141415", hover: "#18181a", line: "#1e1e20", "line-2": "#2a2a2d", text: "#f2f2f2", sub: "#9a9aa0", mute: "#636368", "primary-bg": "#ffffff", "primary-fg": "#000000" },
  },
  {
    id: "graphite", name: "Graphite", dark: true,
    t: { bg: "#15171b", page: "#1a1d22", card: "#20242a", "card-2": "#262a31", hover: "#2b3038", line: "#2f343c", "line-2": "#3b414b", text: "#e8eaee", sub: "#a3a9b4", mute: "#717885", "primary-bg": "#e8eaee", "primary-fg": "#15171b" },
  },
  {
    id: "pxl", name: "PXL", dark: true,
    t: { bg: "#0a0912", page: "#0f0d1a", card: "#151225", "card-2": "#1b172e", hover: "#211c38", line: "#26203d", "line-2": "#332b52", text: "#eeeaff", sub: "#a49cc4", mute: "#6d6690", "primary-bg": "#c9f24d", "primary-fg": "#0a0912" },
  },
  {
    id: "paper", name: "Paper", dark: false,
    t: { bg: "#ecebe7", page: "#f6f5f2", card: "#ffffff", "card-2": "#f1f0ec", hover: "#e9e8e3", line: "#e2e0da", "line-2": "#d3d1ca", text: "#1b1b1a", sub: "#5f5e5a", mute: "#8f8d86", "primary-bg": "#1b1b1a", "primary-fg": "#ffffff" },
  },
];

export const ACCENTS = ["#6aa6ff", "#3ecf8e", "#c9f24d", "#a78bfa", "#f0a33a", "#f2667f", "#2fd3b4", "#ededed"];

export const DEFAULT: ThemePrefs = { preset: "midnight", accent: "#6aa6ff", overrides: {}, motion: "full" };

export function applyTheme(p: ThemePrefs) {
  const preset = PRESETS.find((x) => x.id === p.preset) ?? PRESETS[0];
  const root = document.documentElement;
  const t = { ...preset.t, ...p.overrides };
  for (const [k, v] of Object.entries(t)) root.style.setProperty(`--${k}`, v);
  root.style.setProperty("--accent", p.accent);
  root.style.setProperty("--accent-bg", hexA(p.accent, 0.14));
  root.style.colorScheme = preset.dark ? "dark" : "light";
  root.dataset.theme = preset.dark ? "dark" : "light";
  root.dataset.motion = p.motion;
}

export function hexA(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export async function loadTheme(): Promise<ThemePrefs> {
  try {
    const raw = await api.uiGet("theme");
    return raw ? { ...DEFAULT, ...JSON.parse(raw) } : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

export async function saveTheme(p: ThemePrefs) {
  applyTheme(p);
  await api.uiSet("theme", JSON.stringify(p));
}
