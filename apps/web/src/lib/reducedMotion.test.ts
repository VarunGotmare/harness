import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { setVznPrefs } from "../components/vzn/vznPrefs";
import { onReducedMotionChange, prefersReducedMotion } from "./reducedMotion";

afterEach(() => {
  setVznPrefs({ motion: "full" });
});

describe("prefersReducedMotion", () => {
  it("follows VZN's Motion setting, not only the OS", () => {
    expect(prefersReducedMotion()).toBe(false);
    setVznPrefs({ motion: "reduced" });
    expect(prefersReducedMotion()).toBe(true);
  });

  it("tells watchers when the Motion setting changes, until they stop", () => {
    const listener = vi.fn();
    const stop = onReducedMotionChange(listener);
    setVznPrefs({ motion: "reduced" });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    setVznPrefs({ motion: "full" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
