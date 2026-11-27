import { scopeProjectRef } from "@t3tools/client-runtime/environment";

import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useProjects, useVisibleThreadShells } from "../../../state/entities";
import { sortScopedProjectsForSidebar } from "../../Sidebar.logic";

/** Opens a new chat in the most recently used project with the prompt waiting in the composer. */
export function useStartChat() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const handleNewThread = useNewThreadHandler();
  const recent = sortScopedProjectsForSidebar(
    projects.filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  )[0];
  return async (prompt: string) => {
    if (!recent) return false;
    const opened = await handleNewThread(scopeProjectRef(recent.environmentId, recent.id), {
      prompt,
    });
    return opened !== null;
  };
}
