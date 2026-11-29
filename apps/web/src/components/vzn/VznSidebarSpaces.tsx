import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "../ui/sidebar";
import { taskTitle } from "./agents";
import { SpaceStateDot, spaceOfThread, useRouteThread, useSpaceFamilies } from "./SpaceParts";
import { listSpaces, SPACE_STATE_ORDER, spaceThreadState } from "./spaces";
import { openProjectChat } from "./useAgentWorkspace";
import { setVznPrefs, useVznPrefs } from "./vznPrefs";

const SHOWN_THREADS = 6;

/**
 * Spaces above the chats. Only the open Space unfolds to its threads, so the sidebar stays a list
 * of places; the full board of a Space's threads is its Threads panel.
 */
export function VznSidebarSpaces() {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  const route = useRouteThread();
  const collapsed = useVznPrefs().spacesCollapsed;
  const [showAll, setShowAll] = useState(false);
  const spaces = listSpaces(threads);
  const open = spaceOfThread(spaces, route);
  useSpaceFamilies(spaces);

  return (
    <SidebarGroup data-tour="spaces">
      <SidebarMenu>
        <SidebarMenuItem>
          <div className="flex h-6 items-center gap-1 pr-1 pl-2 text-muted-foreground text-xs">
            <button
              type="button"
              aria-label={collapsed ? gt("Expand Spaces") : gt("Collapse Spaces")}
              onClick={() => setVznPrefs({ spacesCollapsed: !collapsed })}
              className="-ml-1 inline-flex size-4 items-center justify-center rounded hover:text-foreground"
            >
              <ChevronRightIcon
                className={cn("size-3 transition-transform", !collapsed && "rotate-90")}
              />
            </button>
            <span className="flex-1 truncate">{gt("Spaces")}</span>
            <button
              type="button"
              aria-label={gt("New space")}
              onClick={() => void navigate({ to: "/agent-projects", search: { new: true } })}
              className="inline-flex size-5 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
            >
              <PlusIcon className="size-3.5" />
            </button>
          </div>
        </SidebarMenuItem>
        {collapsed
          ? null
          : spaces.map((space) => {
              const { orchestrator } = space;
              const project = projects.find(
                (candidate) =>
                  candidate.environmentId === orchestrator.environmentId &&
                  candidate.id === orchestrator.projectId,
              );
              const isOpen = open?.orchestrator.id === orchestrator.id;
              const rows = space.threads.toSorted(
                (a, b) =>
                  SPACE_STATE_ORDER.indexOf(spaceThreadState(a)) -
                    SPACE_STATE_ORDER.indexOf(spaceThreadState(b)) ||
                  b.updatedAt.localeCompare(a.updatedAt),
              );
              const shown = showAll ? rows : rows.slice(0, SHOWN_THREADS);
              return (
                <SidebarMenuItem key={`${orchestrator.environmentId}:${orchestrator.id}`}>
                  <SidebarMenuButton
                    size="sm"
                    isActive={isOpen && route?.threadId === orchestrator.id}
                    onClick={() =>
                      openProjectChat(
                        navigate,
                        scopeThreadRef(orchestrator.environmentId, orchestrator.id),
                      )
                    }
                  >
                    {project ? (
                      <ProjectFavicon project={project} className="size-4" />
                    ) : (
                      <span className="size-4" />
                    )}
                    <span className="flex-1 truncate">{project?.title ?? orchestrator.title}</span>
                    {space.needsYou > 0 ? (
                      <span className="rounded-full bg-warning/15 px-1.5 text-3xs text-warning tabular-nums">
                        {space.needsYou}
                      </span>
                    ) : space.working > 0 ? (
                      <SpaceStateDot state="working" />
                    ) : null}
                  </SidebarMenuButton>
                  {isOpen && rows.length > 0 ? (
                    <SidebarMenuSub className="mr-0 min-w-0 overflow-hidden">
                      {shown.map((thread) => (
                        <SidebarMenuSubItem key={thread.id}>
                          <SidebarMenuSubButton
                            size="sm"
                            isActive={route?.threadId === thread.id}
                            render={<button type="button" className="w-full" />}
                            onClick={() =>
                              openProjectChat(
                                navigate,
                                scopeThreadRef(thread.environmentId, thread.id),
                              )
                            }
                          >
                            <SpaceStateDot state={spaceThreadState(thread)} />
                            <span className="min-w-0 flex-1 truncate">{taskTitle(thread)}</span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                      {rows.length > SHOWN_THREADS ? (
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton
                            size="sm"
                            render={<button type="button" className="w-full" />}
                            className="text-muted-foreground"
                            onClick={() => setShowAll((value) => !value)}
                          >
                            {showAll
                              ? gt("Show fewer")
                              : gt("{count} more", { count: rows.length - SHOWN_THREADS })}
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ) : null}
                    </SidebarMenuSub>
                  ) : null}
                </SidebarMenuItem>
              );
            })}
        {!collapsed && spaces.length === 0 ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              onClick={() => void navigate({ to: "/agent-projects", search: { new: true } })}
            >
              <PlusIcon />
              <span className="flex-1 truncate text-muted-foreground">{gt("Start a space")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ) : null}
      </SidebarMenu>
    </SidebarGroup>
  );
}
