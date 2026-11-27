import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import * as Option from "effect/Option";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useEnvironmentThread } from "../../state/threads";
import { formatShortTimestamp } from "../../timestampFormat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskRouteParams, taskTitle, type VznAgent } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { VznPage } from "./VznParts";

/** Each project, its branch, and the agents that have worked in it. */
export function VznProjectsPage() {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const { agents, threads, projects } = useAgentWorkspace();
  const rows = projects.map((project) => {
    const own = threads.filter(
      (thread) => thread.environmentId === project.environmentId && thread.projectId === project.id,
    );
    const crew = agents.filter((agent) =>
      own.some((thread) => agentForThread(thread, agents)?.name === agent.name),
    );
    return { project, own, crew, branch: own.find((thread) => thread.branch)?.branch ?? null };
  });
  return (
    <VznPage
      title={gt("Projects")}
      subtitle={
        <T>
          <Var>{projects.length}</Var> projects
        </T>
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
          {rows.map(({ project, own, crew, branch }) => (
            <TableRow key={`${project.environmentId}:${project.id}`}>
              <TableCell>
                <span className="font-medium">{project.title}</span>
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
          ))}
        </TableBody>
      </Table>
    </VznPage>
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
