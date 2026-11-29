import { createFileRoute } from "@tanstack/react-router";

import { PluginsSettingsPanel } from "../components/vzn/plugins/PluginsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/plugins")({
  component: PluginsSettingsPanel,
});
