import type { VznMod } from "@t3tools/contracts";

import { isSafeThemeToken } from "./modDocument";
import { useMods } from "./useMods";

const warned = new Set<string>();

// A theme author sees why a value had no effect, once per value rather than on every render.
function warnDroppedToken(modId: string, name: string, value: unknown): void {
  const key = `${modId}\u0000${name}\u0000${String(value)}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(
    `VZN theme mod "${modId}": ignored ${name}. Theme values may be colours, font lists (font tokens), lengths (radius and spacing tokens) or plain shadows (shadow tokens); url(), image-set(), escapes and ; { } < > @ are not allowed.`,
  );
}

/** A theme mod's colours, as !important rules so they win over the inline colours a theme sets. */
export function themeModCss(mod: VznMod | undefined): string {
  const tokens = mod?.config?.tokens;
  if (tokens === null || typeof tokens !== "object") return "";
  const lines = Object.entries(tokens as Record<string, unknown>)
    .filter((entry): entry is [string, string] => {
      if (isSafeThemeToken(entry[0], entry[1])) return true;
      warnDroppedToken(mod?.id ?? "", entry[0], entry[1]);
      return false;
    })
    .map(([name, value]) => `${name}: ${value.trim()} !important;`);
  return lines.length === 0 ? "" : `:root { ${lines.join(" ")} }`;
}

const activeThemeMod = (mods: ReadonlyArray<VznMod>) =>
  mods.find((mod) => mod.kind === "theme" && mod.enabled);

/** Applies the theme mod that is turned on, if any. */
export function ModThemeHost() {
  const { mods } = useMods();
  const css = themeModCss(activeThemeMod(mods));
  return css ? <style data-vzn-theme-mod>{css}</style> : null;
}
