import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  ActivityIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  ListChecksIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { AgentFace } from "./AgentFace";
import { AGENT_STATE_TONE, agentState, taskRouteParams, taskState, type VznAgent } from "./agents";
import { useLiveVerbLabel, useTaskLive } from "./useTaskLive";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useAgentStateLabel } from "./VznParts";

/** The agent workspace pages, and every agent with what it is doing now. */
export function VznSidebarNav() {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { agents, byAgent, threads } = useAgentWorkspace();
  const [expanded, setExpanded] = useLocalStorage("vzn:sidebar-agent-list", true, Schema.Boolean);
  const working = agents.filter(
    (agent) => agentState(byAgent.get(agent.name) ?? []) === "working",
  ).length;
  const needsYou = threads.filter(
    (thread) => thread.archivedAt === null && taskState(thread) === "needs-you",
  ).length;
  const pages = [
    { to: "/agents", label: gt("Agents"), icon: UsersIcon, badge: 0 },
    { to: "/agent-projects", label: gt("Projects"), icon: FolderIcon, badge: 0 },
    { to: "/tasks", label: gt("Tasks"), icon: ListChecksIcon, badge: needsYou },
    { to: "/workflows", label: gt("Workflows"), icon: WorkflowIcon, badge: 0 },
    { to: "/files", label: gt("Files"), icon: FileIcon, badge: 0 },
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
            onClick={() => setExpanded(!expanded)}
            className="mt-2 flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-muted-foreground text-xs hover:text-foreground"
          >
            <span className="flex-1 text-left">{gt("Agents")}</span>
            <span>
              {working > 0
                ? gt("{count} working", { count: working })
                : gt("{count} ready", { count: agents.length })}
            </span>
            <ChevronRightIcon
              className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")}
            />
          </button>
        ) : null}
        {agents.length > 0 && expanded ? (
          <SidebarMenu>
            {agents.map((agent) => (
              <SidebarAgentRow key={agent.name} agent={agent} own={byAgent.get(agent.name) ?? []} />
            ))}
          </SidebarMenu>
        ) : null}
      </SidebarGroup>
    </div>
  );
}

function SidebarAgentRow({
  agent,
  own,
}: {
  readonly agent: VznAgent;
  readonly own: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const stateLabel = useAgentStateLabel();
  const verbLabel = useLiveVerbLabel();
  const state = agentState(own);
  const running = own.find((thread) => taskState(thread) === "running");
  const live = useTaskLive(running, running !== undefined);
  const latest = running ?? own[0];
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        size="sm"
        render={
          latest ? (
            <Link to="/task/$taskEnvironmentId/$taskId" params={taskRouteParams(latest)} />
          ) : (
            <Link to="/agents" />
          )
        }
      >
        <AgentFace agent={agent} state={state} size={16} animated />
        <span className="flex-1 truncate">{agent.label}</span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
          <span
            aria-hidden
            className="size-1.5 rounded-full"
            style={{ backgroundColor: AGENT_STATE_TONE[state] }}
          />
          {live ? verbLabel(live.verb) : stateLabel(state)}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
