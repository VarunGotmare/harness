import { createFileRoute } from "@tanstack/react-router";

import { VznBoardPage } from "../components/vzn/VznBoardPage";

export const Route = createFileRoute("/_chat/board")({
  component: VznBoardPage,
});
