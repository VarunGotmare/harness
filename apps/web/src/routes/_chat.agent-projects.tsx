import { createFileRoute } from "@tanstack/react-router";

import { VznSpacesPage } from "../components/vzn/VznSpacesPage";

export const Route = createFileRoute("/_chat/agent-projects")({
  validateSearch: (search: Record<string, unknown>): { new?: true } =>
    search.new === true || search.new === "true" ? { new: true } : {},
  component: VznSpacesPage,
});
