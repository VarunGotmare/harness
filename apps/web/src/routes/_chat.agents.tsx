import { createFileRoute } from "@tanstack/react-router";

import { VznAgentsPage } from "../components/vzn/VznAgentsPage";

export const Route = createFileRoute("/_chat/agents")({
  component: VznAgentsPage,
});
