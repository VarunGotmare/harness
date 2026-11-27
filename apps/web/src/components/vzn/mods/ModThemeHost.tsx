import type { VznMod } from "@t3tools/contracts";

import { useMods } from "./useMods";

/** A theme mod's colours, as !important rules so they win over the inline colours a theme sets. */
function themeModCss(mod: VznMod | undefined): string {
  const tokens = mod?.config?.tokens;
  if (tokens === null || typeof tokens !== "object") return "";
  const lines = Object.entries(tokens as Record<string, unknown>)
    .filter(
      (entry): entry is [string, string] =>
        /^--[a-z0-9-]+$/.test(entry[0]) && typeof entry[1] === "string" && !/[;{}<]/.test(entry[1]),
    )
    .map(([name, value]) => `${name}: ${value} !important;`);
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
