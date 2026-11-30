import { describe, expect, it } from "vite-plus/test";

import { DESKTOP_RENDERER_ORIGINS } from "./httpCors.ts";

describe("desktop renderer origins", () => {
  it("allows the release, dev and local test build renderers", () => {
    expect([...DESKTOP_RENDERER_ORIGINS]).toEqual([
      "t3code://app",
      "t3code-dev://app",
      "vzn-test://app",
    ]);
  });
});
