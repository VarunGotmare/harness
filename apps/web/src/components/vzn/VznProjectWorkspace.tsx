import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { MessageSquareIcon, SendIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { claudeProjectNotes, claudeProjectNotesSave } from "../../state/claudeAgents";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import { ProjectRepositoriesSettings } from "../settings/ProjectRepositoriesSettings";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { AgentFace } from "./AgentFace";
import {
  agentForThread,
  modelLabel,
  taskRouteParams,
  taskState,
  taskTitle,
  type TaskState,
  type VznAgent,
} from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { SectionTitle, TaskStateLabel, VznPage } from "./VznParts";

const COORDINATOR_TAG = "vzn:coordinator";

const STATE_ORDER: Record<TaskState, number> = {
  "needs-you": 0,
  running: 1,
  queued: 2,
  failed: 3,
  completed: 4,
};

/** Delegated threads inherit their lead's tags, so only a top-level thread is the coordinator. */
function isCoordinatorThread(thread: EnvironmentThreadShell) {
  return (
    thread.lineage.parentThreadId === null && (thread.source.tags ?? []).includes(COORDINATOR_TAG)
  );
}

function ThreadRow({
  thread,
  agent,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
}) {
  const { timestampFormat } = usePrimarySettings();
  const linkClass = "flex min-w-0 flex-1 items-center gap-2.5 text-sm hover:underline";
  const body = (
    <>
      {agent ? (
        <AgentFace agent={agent} size={18} />
      ) : (
        <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 truncate">{agent ? taskTitle(thread) : thread.title}</span>
    </>
  );
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      {agent ? (
        <Link
          to="/task/$taskEnvironmentId/$taskId"
          params={taskRouteParams(thread)}
          className={linkClass}
        >
          {body}
        </Link>
      ) : (
        <Link
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
          className={linkClass}
        >
          {body}
        </Link>
      )}
      <span className="hidden shrink-0 font-mono text-muted-foreground text-xs sm:inline">
        {modelLabel(thread.modelSelection.model)}
      </span>
      <TaskStateLabel state={taskState(thread)} />
      <span className="w-16 shrink-0 text-right text-muted-foreground text-xs">
        {formatShortTimestamp(thread.updatedAt, timestampFormat)}
      </span>
    </li>
  );
}

function ProjectNotes({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const notes = useEnvironmentQuery(claudeProjectNotes({ environmentId, input: { projectId } }));
  const save = useAtomCommand(claudeProjectNotesSave);
  const [draft, setDraft] = useState<{ instructions: string; memory: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const current = draft ?? notes.data ?? { instructions: "", memory: "" };
  const dirty = draft !== null;
  return (
    <section className="grid gap-3">
      <SectionTitle
        action={
          <Button
            size="xs"
            disabled={!dirty || saving}
            onClick={async () => {
              setSaving(true);
              const result = await save({ environmentId, input: { projectId, ...current } });
              setSaving(false);
              if (result._tag === "Success") setDraft(null);
              else
                toastManager.add({ type: "error", title: gt("Could not save the project notes") });
            }}
          >
            <T>Save</T>
          </Button>
        }
      >
        <T>Instructions and memory</T>
      </SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-sm">
            <T>Instructions</T>
          </span>
          <span className="text-muted-foreground text-xs">
            <T>Every chat and agent in this project follows these.</T>
          </span>
          <Textarea
            rows={8}
            value={current.instructions}
            placeholder={gt(
              "For example: use pnpm, keep PRs small, never touch the billing folder.",
            )}
            onChange={(event) => setDraft({ ...current, instructions: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm">
            <T>Memory</T>
          </span>
          <span className="text-muted-foreground text-xs">
            <T>Lasting facts agents saved here. They read it in every thread and add to it.</T>
          </span>
          <Textarea
            rows={8}
            value={current.memory}
            placeholder={gt("Empty so far.")}
            onChange={(event) => setDraft({ ...current, memory: event.target.value })}
          />
        </label>
      </div>
    </section>
  );
}

/** A project as a workspace: a coordinator chat, the threads it opens, its folders and notes. */
export function VznProjectWorkspace({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { agents, allThreads, projects, startTask, sendToThread } = useAgentWorkspace();
  const groups = useSettingsProjectGroups();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const group = groups.find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
    ),
  );
  const member = group?.memberProjects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );

  if (!project) {
    return (
      <VznPage title={gt("Project")}>
        <p className="text-muted-foreground text-sm">
          <T>This project is loading or no longer exists.</T>
        </p>
      </VznPage>
    );
  }

  const own = allThreads.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.projectId === projectId &&
      thread.archivedAt === null,
  );
  const coordinator = own.find(isCoordinatorThread);
  const lead = agents.find((agent) => agent.lead) ?? agents[0];
  const others = own
    .filter((thread) => thread !== coordinator)
    .toSorted(
      (a, b) =>
        STATE_ORDER[taskState(a)] - STATE_ORDER[taskState(b)] ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const folderCount = 1 + (project.trackedFolders?.length ?? 0);

  const openCoordinator = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });

  const send = async () => {
    const text = message.trim();
    if (text === "" || !lead || sending) return;
    setSending(true);
    const ok = coordinator
      ? await sendToThread(coordinator, lead, text)
      : await startTask(lead, text, project, {
          title: gt("Coordinator"),
          tags: [COORDINATOR_TAG],
          worktree: false,
          open: "chat",
        });
    setSending(false);
    if (!ok) {
      toastManager.add({ type: "error", title: gt("The message could not be sent") });
      return;
    }
    setMessage("");
    if (coordinator) openCoordinator(coordinator);
  };

  return (
    <VznPage
      title={project.title}
      subtitle={
        <T>
          <Var>{folderCount}</Var> folders · <Var>{own.length}</Var> threads
        </T>
      }
      actions={
        group ? (
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/projects/$projectKey" params={{ projectKey: group.projectKey }} />}
          >
            <SettingsIcon />
            <T>Settings</T>
          </Button>
        ) : null
      }
    >
      <section className="grid gap-3">
        <SectionTitle
          action={
            coordinator ? (
              <Button size="xs" variant="outline" onClick={() => openCoordinator(coordinator)}>
                <MessageSquareIcon />
                <T>Open chat</T>
              </Button>
            ) : null
          }
        >
          <T>Coordinator</T>
        </SectionTitle>
        <div className="grid gap-3 rounded-xl border bg-card p-3">
          <div className="flex items-center gap-2.5">
            {lead ? <AgentFace agent={lead} size={22} animated /> : null}
            <div className="grid min-w-0 flex-1">
              <span className="font-medium text-sm">
                {lead ? lead.label : <T>No lead agent</T>}
              </span>
              <span className="truncate text-muted-foreground text-xs">
                {coordinator ? (
                  taskTitle(coordinator)
                ) : (
                  <T>Plans the work and opens a thread for each part.</T>
                )}
              </span>
            </div>
            {coordinator ? <TaskStateLabel state={taskState(coordinator)} /> : null}
          </div>
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={message}
              disabled={!lead}
              placeholder={
                lead
                  ? gt("Ask {name} to plan and split the work…", { name: lead.label })
                  : gt("Add a lead agent on the Agents page first.")
              }
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send();
              }}
            />
            <Button
              size="icon"
              aria-label={gt("Send")}
              disabled={!lead || sending || message.trim() === ""}
              onClick={() => void send()}
            >
              <SendIcon />
            </Button>
          </div>
        </div>
      </section>

      <section className="grid gap-3">
        <SectionTitle>
          <T>Threads</T>
        </SectionTitle>
        {others.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            <T>Threads the coordinator opens show up here with their agent, model and status.</T>
          </p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {others.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} agent={agentForThread(thread, agents)} />
            ))}
          </ul>
        )}
      </section>

      {member ? <ProjectRepositoriesSettings members={[member]} /> : null}

      <ProjectNotes environmentId={environmentId} projectId={projectId} />
    </VznPage>
  );
}
