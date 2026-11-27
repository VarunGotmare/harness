import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { VznTaskPage } from "../components/vzn/VznTaskPage";

// Not $environmentId/$threadId: the chat layout opens a thread for any route carrying those.
export const Route = createFileRoute("/_chat/task/$taskEnvironmentId/$taskId")({
  component: TaskRoute,
});

function TaskRoute() {
  const { taskEnvironmentId, taskId } = Route.useParams();
  return (
    <VznTaskPage environmentId={taskEnvironmentId as EnvironmentId} threadId={taskId as ThreadId} />
  );
}
