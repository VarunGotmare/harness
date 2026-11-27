import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  ActivityIcon,
  ChevronRightIcon,
  ListChecksIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { AgentFace } from "./AgentFace";
import { AGENT_STATE_TONE, agentState, taskState } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useAgentStateLabel } from "./VznParts";

/** The agent workspace pages, and every agent with what it is doing now. */
export function VznSidebarNav() {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { agents, byAgent, threads } = useAgentWorkspace();
  const stateLabel = useAgentStateLabel();
  const [expanded, setExpanded] = useLocalStorage("vzn:sidebar-agents-open", false, Schema.Boolean);
  const needsYou = threads.filter(
    (thread) => thread.archivedAt === null && taskState(thread) === "needs-you",
  ).length;
  const pages = [
    { to: "/agents", label: gt("Agents"), icon: UsersIcon, badge: 0 },
    { to: "/tasks", label: gt("Tasks"), icon: ListChecksIcon, badge: needsYou },
    { to: "/workflows", label: gt("Workflows"), icon: WorkflowIcon, badge: 0 },
    { to: "/activity", label: gt("Activity"), icon: ActivityIcon, badge: 0 },
  ] as const;

  return (
    <div className="border-b py-1.5">
      <SidebarGroup>
        <SidebarMenu>
          {pages.map((page) => (
            <SidebarMenuItem key={page.to}>
              <SidebarMenuButton
                size="sm"
                isActive={pathname === page.to}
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
        </SidebarMenu>
        {agents.length > 0 ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? gt("Hide agent list") : gt("Show agent list")}
            onClick={() => setExpanded(!expanded)}
            className="mt-1 flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent"
          >
            <ChevronRightIcon
              className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")}
            />
            <span className="flex min-w-0 flex-1 gap-1 overflow-hidden">
              {agents.map((agent) => (
                <AgentFace
                  key={agent.name}
                  agent={agent}
                  state={agentState(byAgent.get(agent.name) ?? [])}
                  size={16}
                />
              ))}
            </span>
          </button>
        ) : null}
        {agents.length > 0 && expanded ? (
          <SidebarMenu>
            {agents.map((agent) => {
              const own = byAgent.get(agent.name) ?? [];
              const state = agentState(own);
              const latest = own[0];
              return (
                <SidebarMenuItem key={agent.name}>
                  <SidebarMenuButton
                    size="sm"
                    render={
                      latest ? (
                        <Link
                          to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(
                            scopeThreadRef(latest.environmentId, latest.id),
                          )}
                        />
                      ) : (
                        <Link to="/agents" />
                      )
                    }
                  >
                    <AgentFace agent={agent} state={state} size={16} />
                    <span className="flex-1 truncate">{agent.label}</span>
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                      <span
                        aria-hidden
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: AGENT_STATE_TONE[state] }}
                      />
                      {stateLabel(state)}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        ) : null}
      </SidebarGroup>
    </div>
  );
}
