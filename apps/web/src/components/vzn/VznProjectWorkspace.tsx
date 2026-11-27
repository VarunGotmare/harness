import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowUpIcon, SettingsIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { AgentFace } from "./AgentFace";
import { ProjectContext, ProjectThreadList } from "./ProjectPanels";
import { openProjectChat, useAgentWorkspace } from "./useAgentWorkspace";
import { SectionTitle, VznPage } from "./VznParts";

const COORDINATOR_TAG = "vzn:coordinator";

/** Delegated threads inherit their lead's tags, so only a top-level thread is the coordinator. */
function isCoordinatorThread(thread: EnvironmentThreadShell) {
  return (
    thread.lineage.parentThreadId === null && (thread.source.tags ?? []).includes(COORDINATOR_TAG)
  );
}

/**
 * A project's home. Like a Claude project it is the coordinator chat, with the project's threads
 * and context beside it; until the first message there is no chat, so this page stands in.
 */
export function VznProjectWorkspace({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { agents, allThreads, projects, startTask } = useAgentWorkspace();
  const groups = useSettingsProjectGroups();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const coordinator = allThreads.find(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.projectId === projectId &&
      thread.archivedAt === null &&
      isCoordinatorThread(thread),
  );
  const coordinatorId = coordinator?.id ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the project's home is its coordinator chat, a route of its own
  useEffect(() => {
    if (coordinatorId !== null)
      openProjectChat(navigate, scopeThreadRef(environmentId, coordinatorId));
  }, [coordinatorId, environmentId, navigate]);
  const group = groups.find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
    ),
  );
  const lead = agents.find((agent) => agent.lead) ?? agents[0];

  if (!project || coordinator) {
    return (
      <VznPage title={project?.title ?? gt("Project")}>
        <p className="text-muted-foreground text-sm">
          {project ? (
            <T>Opening the project…</T>
          ) : (
            <T>This project is loading or no longer exists.</T>
          )}
        </p>
      </VznPage>
    );
  }

  const send = async () => {
    const text = message.trim();
    if (text === "" || !lead || sending) return;
    setSending(true);
    const ok = await startTask(lead, text, project, {
      title: gt("Coordinator"),
      tags: [COORDINATOR_TAG],
      worktree: false,
      open: "chat",
    });
    setSending(false);
    if (ok) setMessage("");
    else toastManager.add({ type: "error", title: gt("The message could not be sent") });
  };

  return (
    <VznPage
      title={project.title}
      actions={
        group ? (
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/projects/$projectKey" params={{ projectKey: group.projectKey }} />}
          >
            <SettingsIcon />
            <T>Project settings</T>
          </Button>
        ) : null
      }
    >
      <section className="mx-auto grid w-full max-w-2xl gap-4 pt-10">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted">
            <ProjectFavicon project={project} className="size-5" />
          </span>
          <h2 className="font-semibold text-xl">{project.title}</h2>
        </div>
        <div className="grid gap-2 rounded-2xl border bg-card p-3">
          <Textarea
            rows={3}
            unstyled
            value={message}
            disabled={!lead}
            placeholder={
              lead ? gt("Ask Claude a question or start a task…") : gt("Add a lead agent first.")
            }
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="flex items-center gap-2">
            {lead ? <AgentFace agent={lead} size={18} /> : null}
            <span className="flex-1 text-muted-foreground text-xs">
              {lead ? (
                <T>
                  <Var>{lead.label}</Var> coordinates: it plans the work and opens a thread for each
                  part.
                </T>
              ) : null}
            </span>
            <Button
              size="icon-sm"
              aria-label={gt("Send")}
              disabled={!lead || sending || message.trim() === ""}
              onClick={() => void send()}
            >
              <ArrowUpIcon />
            </Button>
          </div>
        </div>
      </section>
      <section className="mx-auto grid w-full max-w-2xl gap-3">
        <SectionTitle>
          <T>Threads</T>
        </SectionTitle>
        <ProjectThreadList
          environmentId={environmentId}
          projectId={projectId}
          onOpen={(thread) =>
            openProjectChat(navigate, scopeThreadRef(thread.environmentId, thread.id))
          }
        />
      </section>
      <section className="mx-auto grid w-full max-w-2xl gap-3">
        <SectionTitle>
          <T>Context</T>
        </SectionTitle>
        <ProjectContext environmentId={environmentId} projectId={projectId} />
      </section>
    </VznPage>
  );
}
