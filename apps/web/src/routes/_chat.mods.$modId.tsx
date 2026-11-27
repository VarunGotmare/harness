import { createFileRoute } from "@tanstack/react-router";

import { ModPage } from "../components/vzn/mods/ModPage";

function ModRoute() {
  const { modId } = Route.useParams();
  return <ModPage key={modId} modId={modId} />;
}

export const Route = createFileRoute("/_chat/mods/$modId")({
  component: ModRoute,
});
