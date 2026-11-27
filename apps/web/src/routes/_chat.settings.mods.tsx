import { createFileRoute } from "@tanstack/react-router";

import { ModsSettingsPanel } from "../components/vzn/mods/ModsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/mods")({
  component: ModsSettingsPanel,
});
