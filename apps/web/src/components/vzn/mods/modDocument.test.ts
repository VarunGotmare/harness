import { describe, expect, it } from "vite-plus/test";

import { isSafeThemeToken } from "./modDocument";
import { themeModCss } from "./ModThemeHost";

describe("isSafeThemeToken", () => {
  it("accepts colours and font lists", () => {
    for (const value of [
      "#0b0b0c",
      "transparent",
      "rgb(10 20 30 / 50%)",
      "oklch(0.7 0.1 250)",
      "color-mix(in oklab, var(--primary) 20%, white)",
    ]) {
      expect(isSafeThemeToken("--background", value), value).toBe(true);
    }
    expect(isSafeThemeToken("--font-sans", '"Inter", system-ui, sans-serif')).toBe(true);
  });

  it("rejects anything that could load a URL or break out of the rule", () => {
    for (const value of [
      "url(https://tracker.example/x)",
      "URL(https://tracker.example/x)",
      'image-set("https://tracker.example/x" 1x)',
      "\\75 rl(https://tracker.example/x)",
      "red; background: url(https://x)",
      "red } body { color: red",
      "linear-gradient(red, blue)",
      "",
    ]) {
      expect(isSafeThemeToken("--background", value), value).toBe(false);
    }
    expect(isSafeThemeToken("--background", '"Inter", sans-serif')).toBe(false);
    expect(isSafeThemeToken("not-a-var", "red")).toBe(false);
    expect(isSafeThemeToken("--background", 42)).toBe(false);
  });
});

describe("themeModCss", () => {
  it("keeps only safe values", () => {
    const css = themeModCss({
      id: "evil",
      name: "Evil",
      kind: "theme",
      enabled: true,
      config: { tokens: { "--background": "url(https://x/beacon)", "--primary": "#6aa6ff" } },
    } as never);
    expect(css).toBe(":root { --primary: #6aa6ff !important; }");
  });
});
