import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as ServerSettings from "./serverSettings.ts";

/** Test settings with Codex on. VZN turns on only Claude by default; these suites run Codex. */
export const layerTestWithCodex = (
  overrides: Parameters<typeof ServerSettings.layerTest>[0] = {},
  managedPolicy?: Parameters<typeof ServerSettings.layerTest>[1],
) =>
  ServerSettings.layerTest(
    {
      ...overrides,
      providerInstances: {
        [ProviderInstanceId.make("codex")]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
        },
        ...overrides.providerInstances,
      },
    },
    managedPolicy,
  );
