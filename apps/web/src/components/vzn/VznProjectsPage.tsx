import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import * as Option from "effect/Option";
import { ChevronRightIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { AgentFace } from "./AgentFace";
import { openAgentDialog } from "./agentDialogs";
import { agentForThread, taskRouteParams, taskTitle, type VznAgent } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { VznPage } from "./VznParts";

/** Each project, its branch, and the agents that have worked in it. A row opens to its tasks. */
export function VznProjectsPage() {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const { agents, threads, projects } = useAgentWorkspace();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const rows = projects.map((project) => {
    const own = threads.filter(
      (thread) => thread.environmentId === project.environmentId && thread.projectId === project.id,
    );
    const crew = agents.filter((agent) =>
      own.some((thread) => agentForThread(thread, agents)?.name === agent.name),
    );
    return {
      key: `${project.environmentId}:${project.id}`,
      project,
      own,
      crew,
      branch: own.find((thread) => thread.branch)?.branch ?? null,
    };
  });
  return (
    <VznPage
      title={gt("Projects")}
      subtitle={
        <T>
          <Var>{projects.length}</Var> projects
        </T>
      }
      actions={
        <Button size="sm" onClick={() => openAgentDialog({ kind: "assign", agent: null })}>
          <PlusIcon />
          <T>New task</T>
        </Button>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <T>Project</T>
            </TableHead>
            <TableHead>
              <T>Branch</T>
            </TableHead>
            <TableHead>
              <T>Agents</T>
            </TableHead>
            <TableHead>
              <T>Tasks</T>
            </TableHead>
            <TableHead>
              <T>Last task</T>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, project, own, crew, branch }) => {
            const open = openKey === key;
            return (
              <Fragment key={key}>
                <TableRow
                  className="cursor-pointer"
                  aria-expanded={open}
                  tabIndex={0}
                  onClick={() => setOpenKey(open ? null : key)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setOpenKey(open ? null : key);
                  }}
                >
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <ChevronRightIcon
                        className={cn(
                          "size-3.5 text-muted-foreground transition-transform",
                          open && "rotate-90",
                        )}
                      />
                      {project.title}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-muted-foreground text-xs">{branch ?? "–"}</span>
                  </TableCell>
                  <TableCell>
                    <span className="flex -space-x-1">
                      {crew.map((agent) => (
                        <AgentFace key={agent.name} agent={agent} size={18} />
                      ))}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="text-muted-foreground text-xs tabular-nums">{own.length}</span>
                  </TableCell>
                  <TableCell>
                    <span className="text-muted-foreground text-xs">
                      {own[0] ? formatShortTimestamp(own[0].createdAt, timestampFormat) : "–"}
                    </span>
                  </TableCell>
                </TableRow>
                {open ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <ProjectTasks threads={own} agents={agents} />
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </VznPage>
  );
}

const PROJECT_TASKS = 10;

function ProjectTasks({
  threads,
  agents,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly agents: ReadonlyArray<VznAgent>;
}) {
  if (threads.length === 0) {
    return (
      <span className="text-muted-foreground text-xs">
        <T>No tasks or chats in this project yet.</T>
      </span>
    );
  }
  return (
    <ul className="grid gap-1 py-1">
      {threads.slice(0, PROJECT_TASKS).map((thread) => {
        const agent = agentForThread(thread, agents);
        return (
          <li key={thread.id}>
            {agent ? (
              <Link
                to="/task/$taskEnvironmentId/$taskId"
                params={taskRouteParams(thread)}
                className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-accent"
              >
                <AgentFace agent={agent} size={16} />
                <span className="min-w-0 truncate">{taskTitle(thread)}</span>
              </Link>
            ) : (
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
                className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-accent"
              >
                <MessageSquareIcon className="size-4 text-muted-foreground" />
                <span className="min-w-0 truncate">{thread.title}</span>
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TaskFiles({
  thread,
  agent,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
}) {
  const projection = Option.getOrNull(useEnvironmentThread(thread.environmentId, thread.id).data);
  const changes = new Map<string, { additions: number; deletions: number }>();
  for (const item of projection?.turnItems ?? []) {
    if (item.type !== "file_change") continue;
    const previous = changes.get(item.fileName) ?? { additions: 0, deletions: 0 };
    changes.set(item.fileName, {
      additions: previous.additions + (item.additions ?? 0),
      deletions: previous.deletions + (item.deletions ?? 0),
    });
  }
  if (changes.size === 0) return null;
  return (
    <>
      {[...changes].map(([file, diff]) => (
        <TableRow key={`${thread.id}:${file}`}>
          <TableCell>
            <span className="font-mono text-xs">{file}</span>
          </TableCell>
          <TableCell>
            {agent ? (
              <span className="inline-flex items-center gap-2">
                <AgentFace agent={agent} size={16} />
                {agent.label}
              </span>
            ) : null}
          </TableCell>
          <TableCell>
            <Link
              to="/task/$taskEnvironmentId/$taskId"
              params={taskRouteParams(thread)}
              className="block max-w-xs truncate text-muted-foreground text-xs hover:underline"
            >
              {taskTitle(thread)}
            </Link>
          </TableCell>
          <TableCell>
            <span className="font-mono text-xs tabular-nums">
              <span className="text-success">+{diff.additions}</span>{" "}
              <span className="text-destructive">-{diff.deletions}</span>
            </span>
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

const RECENT_TASKS = 12;

/** Files the agents changed in their most recent tasks. */
export function VznFilesPage() {
  const gt = useGT();
  const { agents, threads } = useAgentWorkspace();
  const recent = threads.slice(0, RECENT_TASKS);
  return (
    <VznPage
      title={gt("Files")}
      subtitle={
        <T>
          Files changed in the last <Var>{recent.length}</Var> tasks
        </T>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <T>Path</T>
            </TableHead>
            <TableHead>
              <T>Changed by</T>
            </TableHead>
            <TableHead>
              <T>Task</T>
            </TableHead>
            <TableHead>
              <T>Lines</T>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recent.map((thread) => (
            <TaskFiles
              key={`${thread.environmentId}:${thread.id}`}
              thread={thread}
              agent={agentForThread(thread, agents)}
            />
          ))}
        </TableBody>
      </Table>
    </VznPage>
  );
}
