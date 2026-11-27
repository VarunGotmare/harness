import { describe, expect, it } from "vite-plus/test";

import { parseVznManifest } from "./VznModFiles.ts";

describe("parseVznManifest", () => {
  it("reads a panel with defaults for missing switches", () => {
    const mod = parseVznManifest(
      "spend",
      JSON.stringify({ name: "Spend", description: "Tokens per project", icon: "coins" }),
      "/mods/spend",
    );
    expect(mod).toMatchObject({
      id: "spend",
      name: "Spend",
      kind: "panel",
      icon: "coins",
      enabled: true,
      pinned: true,
      order: 0,
    });
  });

  it("keeps the switches and config the file sets", () => {
    const mod = parseVznManifest(
      "dusk",
      JSON.stringify({
        name: "Dusk",
        kind: "theme",
        enabled: false,
        pinned: false,
        order: 3,
        config: { tokens: { "--background": "#111" } },
      }),
      "/mods/dusk",
    );
    expect(mod).toMatchObject({ kind: "theme", enabled: false, pinned: false, order: 3 });
    expect(mod?.config).toEqual({ tokens: { "--background": "#111" } });
  });

  it("skips invalid JSON and bad ids", () => {
    expect(parseVznManifest("x", "{", "/mods/x")).toBeNull();
    expect(parseVznManifest("Bad Id", "{}", "/mods/bad")).toBeNull();
  });
});
