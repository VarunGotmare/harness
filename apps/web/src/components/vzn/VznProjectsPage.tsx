import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import * as Option from "effect/Option";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentThread } from "../../state/threads";
import { openCommandPalette } from "../../commandPaletteBus";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProjectFavicon } from "../ProjectFavicon";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskRouteParams, taskState, taskTitle, type VznAgent } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { VznPage } from "./VznParts";

/** Projects as cards, most recently active first, like Claude's projects list. */
export function VznProjectsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { allThreads, projects } = useAgentWorkspace();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const cards = projects
    .map((project) => {
      const own = allThreads.filter(
        (thread) =>
          thread.environmentId === project.environmentId &&
          thread.projectId === project.id &&
          thread.archivedAt === null,
      );
      const lastActivity = own.reduce(
        (latest, thread) => (thread.updatedAt > latest ? thread.updatedAt : latest),
        project.updatedAt,
      );
      return {
        key: `${project.environmentId}:${project.id}`,
        project,
        lastActivity,
        working: own.filter((thread) => taskState(thread) === "running").length,
      };
    })
    .filter(({ project }) => project.title.toLowerCase().includes(needle))
    .toSorted((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  return (
    <VznPage
      title={gt("Projects")}
      actions={
        <>
          <Input
            size="sm"
            className="w-48"
            type="search"
            placeholder={gt("Search projects")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
            <PlusIcon />
            <T>New project</T>
          </Button>
        </>
      }
    >
      {cards.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {needle === "" ? (
            <T>No projects yet. Add a folder or a GitHub repo to start one.</T>
          ) : (
            <T>No projects match.</T>
          )}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
          {cards.map(({ key, project, lastActivity, working }) => (
            <button
              key={key}
              type="button"
              className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3.5 text-start transition-colors hover:bg-muted/50"
              onClick={() =>
                void navigate({
                  to: "/workspace/$projectEnvironmentId/$projectId",
                  params: { projectEnvironmentId: project.environmentId, projectId: project.id },
                })
              }
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                <ProjectFavicon project={project} className="size-4" />
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium text-sm">{project.title}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {formatRelativeTimeLabel(lastActivity)}
                  {working > 0 ? (
                    <T>
                      {" "}
                      · <Var>{working}</Var> working
                    </T>
                  ) : null}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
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
