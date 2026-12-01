import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useVisibleThreadShells } from "../../state/entities";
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
import {
  SpaceStateDot,
  spaceOfThread,
  useRouteThread,
  useSpaceProjectKeys,
  useSpaceActions,
  useSpaceEntries,
  useSpaceFamilies,
} from "./SpaceParts";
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
  const entries = useSpaceEntries();
  const actions = useSpaceActions();
  const route = useRouteThread();
  const routeProject = useParams({ strict: false }) as {
    readonly projectEnvironmentId?: string;
    readonly projectId?: string;
  };
  const collapsed = useVznPrefs().spacesCollapsed;
  const [showAll, setShowAll] = useState(false);
  const spaceProjects = useSpaceProjectKeys();
  const spaces = listSpaces(threads, spaceProjects);
  useSpaceFamilies(spaces);
  const openOrchestrator = spaceOfThread(spaces, route)?.orchestrator;
  const isOpenEntry = (entry: (typeof entries)[number]) =>
    (openOrchestrator !== undefined && entry.orchestrator?.id === openOrchestrator.id) ||
    (routeProject.projectId === entry.project.id &&
      routeProject.projectEnvironmentId === entry.project.environmentId);
  // Pinned Spaces stay listed; any other shows while it is open, like Claude's projects list.
  const listed = entries.filter((entry) => !entry.archived && (entry.pinned || isOpenEntry(entry)));
  const hidden = entries.filter((entry) => !entry.archived).length - listed.length;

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
            <button
              type="button"
              className="flex-1 truncate text-start hover:text-foreground"
              onClick={() => void navigate({ to: "/agent-projects", search: {} })}
            >
              {gt("Spaces")}
            </button>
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
          : listed.map((entry) => {
              const { project, orchestrator } = entry;
              const isOpen = isOpenEntry(entry);
              const rows = entry.threads.toSorted(
                (a, b) =>
                  SPACE_STATE_ORDER.indexOf(spaceThreadState(a)) -
                    SPACE_STATE_ORDER.indexOf(spaceThreadState(b)) ||
                  b.updatedAt.localeCompare(a.updatedAt),
              );
              const shown = showAll ? rows : rows.slice(0, SHOWN_THREADS);
              return (
                <SidebarMenuItem key={`${project.environmentId}:${project.id}`}>
                  <SidebarMenuButton
                    size="sm"
                    isActive={
                      isOpen && (orchestrator === null || route?.threadId === orchestrator.id)
                    }
                    onClick={() => actions.open(entry)}
                  >
                    <ProjectFavicon project={project} className="size-4" />
                    <span className="flex-1 truncate">{project.title}</span>
                    {entry.needsYou > 0 ? (
                      <span className="rounded-full bg-warning/15 px-1.5 text-3xs text-warning tabular-nums">
                        {entry.needsYou}
                      </span>
                    ) : entry.working > 0 ? (
                      <span
                        aria-label={gt("Working")}
                        className="size-1.5 shrink-0 rounded-full bg-info"
                      />
                    ) : entry.inReview > 0 ? (
                      <span
                        aria-label={gt("{count} in review", { count: entry.inReview })}
                        className="rounded-full bg-muted px-1.5 text-3xs text-muted-foreground tabular-nums"
                      >
                        {entry.inReview}
                      </span>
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
        {!collapsed && (listed.length === 0 || hidden > 0) ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              onClick={() =>
                void navigate({
                  to: "/agent-projects",
                  search: entries.length === 0 ? { new: true } : {},
                })
              }
            >
              {entries.length === 0 ? <PlusIcon /> : <LayoutGridIcon />}
              <span className="flex-1 truncate text-muted-foreground">
                {entries.length === 0
                  ? gt("Start a space")
                  : listed.length === 0
                    ? gt("All spaces")
                    : gt("{count} more spaces", { count: hidden })}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ) : null}
      </SidebarMenu>
    </SidebarGroup>
  );
}
