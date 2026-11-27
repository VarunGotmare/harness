import { createFileRoute } from "@tanstack/react-router";

import { VznFilesPage } from "../components/vzn/VznProjectsPage";

export const Route = createFileRoute("/_chat/files")({
  component: VznFilesPage,
});
