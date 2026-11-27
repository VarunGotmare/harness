import { createFileRoute } from "@tanstack/react-router";

import { VznCalendarPage } from "../components/vzn/VznCalendarPage";

export const Route = createFileRoute("/_chat/calendar")({
  component: VznCalendarPage,
});
