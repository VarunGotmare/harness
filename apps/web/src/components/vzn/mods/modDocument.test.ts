import { describe, expect, it, vi } from "vite-plus/test";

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

  it("accepts lengths for radius and spacing tokens and plain shadows", () => {
    expect(isSafeThemeToken("--radius", ".75rem")).toBe(true);
    expect(isSafeThemeToken("--spacing", "4px 8px")).toBe(true);
    expect(isSafeThemeToken("--gap", "0")).toBe(true);
    expect(isSafeThemeToken("--shadow", "0 1px 2px rgb(0 0 0 / 10%)")).toBe(true);
    expect(
      isSafeThemeToken("--card-shadow", "inset 0 0 0 1px #fff, 0 4px 12px -2px oklch(0 0 0 / 0.3)"),
    ).toBe(true);
    expect(isSafeThemeToken("--shadow", "none")).toBe(true);
    // Lengths only where a length belongs, and shadows only of lengths and colours.
    expect(isSafeThemeToken("--background", ".75rem")).toBe(false);
    expect(isSafeThemeToken("--radius", "calc(1rem + 2px)")).toBe(false);
    expect(isSafeThemeToken("--radius", "1rem 1rem 1rem 1rem 1rem")).toBe(false);
    expect(isSafeThemeToken("--shadow", "0 1px url(https://x/y)")).toBe(false);
    expect(isSafeThemeToken("--shadow", "0 1px red blue")).toBe(false);
    expect(isSafeThemeToken("--shadow", "0 1px 2px image-set(a 1x)")).toBe(false);
    expect(isSafeThemeToken("--radius", "1rem; background: red")).toBe(false);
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
  it("keeps only safe values and warns once about each dropped one", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const css = themeModCss({
      id: "evil",
      name: "Evil",
      kind: "theme",
      enabled: true,
      config: { tokens: { "--background": "url(https://x/beacon)", "--primary": "#6aa6ff" } },
    } as never);
    expect(css).toBe(":root { --primary: #6aa6ff !important; }");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("--background");
    themeModCss({
      id: "evil",
      name: "Evil",
      kind: "theme",
      enabled: true,
      config: { tokens: { "--background": "url(https://x/beacon)" } },
    } as never);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
