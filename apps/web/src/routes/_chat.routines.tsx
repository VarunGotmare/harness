import { createFileRoute } from "@tanstack/react-router";

import { VznRoutinesPage } from "../components/vzn/VznRoutinesPage";

export const Route = createFileRoute("/_chat/routines")({
  component: VznRoutinesPage,
});
