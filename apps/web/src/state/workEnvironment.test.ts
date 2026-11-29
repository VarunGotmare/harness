import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveWorkEnvironmentId } from "./workEnvironment";

const local = EnvironmentId.make("local");
const mac = EnvironmentId.make("mac");

describe("resolveWorkEnvironmentId", () => {
  it("works on this computer when Remote mode is off", () => {
    expect(
      resolveWorkEnvironmentId({ target: null, primary: local, catalogIds: [local, mac] }),
    ).toBe(local);
  });

  it("works on the chosen computer while it is saved", () => {
    expect(
      resolveWorkEnvironmentId({ target: mac, primary: local, catalogIds: [local, mac] }),
    ).toBe(mac);
  });

  it("falls back to this computer once the chosen one is removed", () => {
    expect(resolveWorkEnvironmentId({ target: mac, primary: local, catalogIds: [local] })).toBe(
      local,
    );
  });

  it("works on the chosen computer when this computer runs no backend", () => {
    expect(resolveWorkEnvironmentId({ target: mac, primary: null, catalogIds: [mac] })).toBe(mac);
  });
});
