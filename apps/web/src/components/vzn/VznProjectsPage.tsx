import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import * as Option from "effect/Option";
import { FolderPlusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentThread } from "../../state/threads";
import { openCommandPalette } from "../../commandPaletteBus";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProjectFavicon } from "../ProjectFavicon";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskRouteParams, taskTitle, type VznAgent } from "./agents";
import { listSpaces } from "./spaces";
import { openProjectChat, useAgentWorkspace } from "./useAgentWorkspace";
import { VznPage } from "./VznParts";

/** Spaces as cards, most recently active first. Each opens its orchestrator and Threads panel. */
export function VznProjectsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { allThreads, projects } = useAgentWorkspace();
  const startNew = useSearch({ from: "/_chat/agent-projects" }).new === true;
  const [creating, setCreating] = useState(startNew);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const spaces = listSpaces(allThreads);
  const cards = spaces
    .map((space) => ({
      space,
      project: projects.find(
        (project) =>
          project.environmentId === space.orchestrator.environmentId &&
          project.id === space.orchestrator.projectId,
      ),
    }))
    .filter(({ project, space }) =>
      (project?.title ?? space.orchestrator.title).toLowerCase().includes(needle),
    );
  const closeNew = () => {
    setCreating(false);
    if (startNew) void navigate({ to: "/agent-projects", search: {}, replace: true });
  };
  return (
    <VznPage
      title={gt("Spaces")}
      subtitle={
        <T>
          Ask once and the orchestrator opens a thread for each part. Threads stay in their Space,
          not in your chats.
        </T>
      }
      actions={
        <>
          <Input
            size="sm"
            className="w-48"
            type="search"
            placeholder={gt("Search spaces")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            <T>New space</T>
          </Button>
        </>
      }
    >
      {cards.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {needle === "" ? (
            <T>No spaces yet. Start one on a folder or repo, then ask it anything.</T>
          ) : (
            <T>No spaces match.</T>
          )}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
          {cards.map(({ space, project }) => (
            <button
              key={`${space.orchestrator.environmentId}:${space.orchestrator.id}`}
              type="button"
              className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3.5 text-start transition-colors hover:bg-muted/50"
              onClick={() =>
                openProjectChat(
                  navigate,
                  scopeThreadRef(space.orchestrator.environmentId, space.orchestrator.id),
                )
              }
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                {project ? <ProjectFavicon project={project} className="size-4" /> : null}
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium text-sm">
                  {project?.title ?? space.orchestrator.title}
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {formatRelativeTimeLabel(space.lastActivity)}
                  {" · "}
                  {gt("{count} threads", { count: space.threads.length })}
                  {space.working > 0 ? (
                    <T>
                      {" "}
                      · <Var>{space.working}</Var> working
                    </T>
                  ) : null}
                </span>
              </span>
              {space.needsYou > 0 ? (
                <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-warning text-xs">
                  {gt("{count} need you", { count: space.needsYou })}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
      <Dialog open={creating} onOpenChange={(open) => (open ? setCreating(true) : closeNew())}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>New space</T>
            </DialogTitle>
            <DialogDescription>
              <T>Pick the folder or repo its threads work in.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1">
              {projects.map((project) => {
                const existing = spaces.find(
                  (space) =>
                    space.orchestrator.environmentId === project.environmentId &&
                    space.orchestrator.projectId === project.id,
                );
                return (
                  <button
                    key={`${project.environmentId}:${project.id}`}
                    type="button"
                    className="flex items-center gap-3 rounded-lg px-3 py-2 text-start hover:bg-muted/50"
                    onClick={() => {
                      setCreating(false);
                      if (existing) {
                        openProjectChat(
                          navigate,
                          scopeThreadRef(
                            existing.orchestrator.environmentId,
                            existing.orchestrator.id,
                          ),
                        );
                        return;
                      }
                      void navigate({
                        to: "/workspace/$projectEnvironmentId/$projectId",
                        params: {
                          projectEnvironmentId: project.environmentId,
                          projectId: project.id,
                        },
                      });
                    }}
                  >
                    <ProjectFavicon project={project} className="size-4" />
                    <span className="min-w-0 flex-1 truncate text-sm">{project.title}</span>
                    {existing ? (
                      <span className="text-muted-foreground text-xs">
                        <T>Has a space</T>
                      </span>
                    ) : null}
                  </button>
                );
              })}
              <Button
                size="sm"
                variant="outline"
                className="mt-2 justify-self-start"
                onClick={() => {
                  closeNew();
                  openCommandPalette({ open: "add-project" });
                }}
              >
                <FolderPlusIcon />
                <T>Add a folder or repo</T>
              </Button>
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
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
