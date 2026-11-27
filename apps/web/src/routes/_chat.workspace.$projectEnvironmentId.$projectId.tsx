import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { VznProjectWorkspace } from "../components/vzn/VznProjectWorkspace";

export const Route = createFileRoute("/_chat/workspace/$projectEnvironmentId/$projectId")({
  component: WorkspaceRoute,
});

function WorkspaceRoute() {
  const { projectEnvironmentId, projectId } = Route.useParams();
  return (
    <VznProjectWorkspace
      environmentId={projectEnvironmentId as EnvironmentId}
      projectId={projectId as ProjectId}
    />
  );
}
