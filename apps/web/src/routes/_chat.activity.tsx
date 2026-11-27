import { createFileRoute } from "@tanstack/react-router";

import { VznActivityPage } from "../components/vzn/VznActivityPage";

export const Route = createFileRoute("/_chat/activity")({
  component: VznActivityPage,
});
