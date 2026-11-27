import { createFileRoute } from "@tanstack/react-router";

import { VznTasksPage } from "../components/vzn/VznTasksPage";

export const Route = createFileRoute("/_chat/tasks")({
  component: VznTasksPage,
});
