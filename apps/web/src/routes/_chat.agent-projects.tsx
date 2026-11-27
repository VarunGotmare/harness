import { createFileRoute } from "@tanstack/react-router";

import { VznProjectsPage } from "../components/vzn/VznProjectsPage";

export const Route = createFileRoute("/_chat/agent-projects")({
  component: VznProjectsPage,
});
