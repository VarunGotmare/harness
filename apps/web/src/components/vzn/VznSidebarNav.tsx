import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";
import {
  ActivityIcon,
  FileIcon,
  FolderIcon,
  ListChecksIcon,
  SquarePenIcon,
  RepeatIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";

import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { taskState } from "./agents";
import { ModsSidebarSection } from "./mods/ModsSidebarSection";
import { useAgentWorkspace } from "./useAgentWorkspace";

/** The agent workspace pages. Each agent's live state is in the agents rail on the right. */
export function VznSidebarNav({
  onNewChat,
  newChatShortcutLabel,
}: {
  readonly onNewChat: (event?: MouseEvent) => void;
  readonly newChatShortcutLabel?: string | null | undefined;
}) {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { threads } = useAgentWorkspace();
  const needsYou = threads.filter(
    (thread) => thread.archivedAt === null && taskState(thread) === "needs-you",
  ).length;
  const pages = [
    { to: "/agents", label: gt("Agents"), icon: UsersIcon, badge: 0 },
    { to: "/agent-projects", label: gt("Projects"), icon: FolderIcon, badge: 0 },
    { to: "/tasks", label: gt("Tasks"), icon: ListChecksIcon, badge: needsYou },
    { to: "/routines", label: gt("Routines"), icon: RepeatIcon, badge: 0 },
    { to: "/workflows", label: gt("Workflows"), icon: WorkflowIcon, badge: 0 },
    { to: "/files", label: gt("Files"), icon: FileIcon, badge: 0 },
    { to: "/activity", label: gt("Activity"), icon: ActivityIcon, badge: 0 },
  ] as const;

  return (
    <div className="border-b py-1.5">
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" onClick={(event) => onNewChat(event)}>
              <SquarePenIcon />
              <span className="flex-1">{gt("New chat")}</span>
              {newChatShortcutLabel ? (
                <span className="text-muted-foreground text-xs">{newChatShortcutLabel}</span>
              ) : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
          {pages.map((page) => (
            <SidebarMenuItem key={page.to}>
              <SidebarMenuButton
                size="sm"
                isActive={
                  pathname === page.to ||
                  (page.to === "/tasks" && (pathname === "/board" || pathname === "/calendar"))
                }
                render={<Link to={page.to} />}
              >
                <page.icon />
                <span className="flex-1">{page.label}</span>
                {page.badge > 0 ? (
                  <span className="text-warning text-xs">
                    {gt("{count} need you", { count: page.badge })}
                  </span>
                ) : null}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
          <ModsSidebarSection />
        </SidebarMenu>
      </SidebarGroup>
    </div>
  );
}
