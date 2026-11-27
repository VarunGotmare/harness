import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  ClaudeProjectNotes,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, MessageSquareIcon, SettingsIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useRightPanelStore } from "../../rightPanelStore";
import { claudeProjectNotes, claudeProjectNotesSave } from "../../state/claudeAgents";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { ProjectRepositoriesSettings } from "../settings/ProjectRepositoriesSettings";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { VoiceTextarea } from "./VoiceTextarea";
import { AgentFace } from "./AgentFace";
import { agentForThread, modelLabel, taskState, taskTitle, type TaskState } from "./agents";
import { EMPTY_NOTES, ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { TaskStateLabel } from "./VznParts";

const STATE_ORDER: Record<TaskState, number> = {
  "needs-you": 0,
  running: 1,
  queued: 2,
  failed: 3,
  completed: 4,
};

/** The project the panel's thread belongs to. */
function useHostProject(threadRef: ScopedThreadRef) {
  const { allThreads } = useAgentWorkspace();
  const host = allThreads.find(
    (thread) =>
      thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
  );
  return { host };
}

function ThreadRow({
  thread,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly onOpen: () => void;
}) {
  const { agents } = useAgentWorkspace();
  const { timestampFormat } = usePrimarySettings();
  const agent = agentForThread(thread, agents);
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-start hover:bg-muted/50"
        onClick={onOpen}
      >
        {agent ? (
          <AgentFace agent={agent} size={18} />
        ) : (
          <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate text-sm">
          {agent ? taskTitle(thread) : thread.title}
        </span>
        <span className="hidden shrink-0 font-mono text-muted-foreground text-xs @[22rem]:inline">
          {modelLabel(thread.modelSelection.model)}
        </span>
        <TaskStateLabel state={taskState(thread)} />
        <span className="w-12 shrink-0 text-right text-muted-foreground text-xs">
          {formatShortTimestamp(thread.updatedAt, timestampFormat)}
        </span>
      </button>
    </li>
  );
}

/** A project's threads, most urgent first. */
export function ProjectThreadList({
  environmentId,
  projectId,
  excludeThreadId,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly excludeThreadId?: string;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const { allThreads } = useAgentWorkspace();
  const threads = allThreads
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.projectId === projectId &&
        thread.id !== excludeThreadId &&
        thread.archivedAt === null,
    )
    .toSorted(
      (a, b) =>
        STATE_ORDER[taskState(a)] - STATE_ORDER[taskState(b)] ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  return threads.length === 0 ? (
    <p className="px-3 py-6 text-center text-muted-foreground text-sm">
      <T>Threads the coordinator opens show up here, with their model and status.</T>
    </p>
  ) : (
    <ul className="@container grid gap-0.5">
      {threads.map((thread) => (
        <ThreadRow key={thread.id} thread={thread} onOpen={() => onOpen(thread)} />
      ))}
    </ul>
  );
}

/** The project's other threads; one opens beside the chat, with its own composer to steer it. */
export function ProjectThreadsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { host } = useHostProject(threadRef);
  if (!host) return null;
  return (
    <div className="h-full overflow-y-auto p-2">
      <ProjectThreadList
        environmentId={host.environmentId}
        projectId={host.projectId}
        excludeThreadId={host.id}
        onOpen={(thread) => useRightPanelStore.getState().openThread(threadRef, thread.id)}
      />
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  readonly title: ReactNode;
  readonly count?: number;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="grid gap-1">
      <button
        type="button"
        className="flex items-center gap-1.5 px-1 py-1 text-start font-medium text-sm"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? (
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        ) : (
          <ChevronRightIcon className="size-3.5 text-muted-foreground" />
        )}
        {title}
        {count === undefined ? null : (
          <span className="font-normal text-muted-foreground text-xs">
            <Var>{count}</Var>
          </span>
        )}
      </button>
      {open ? <div className="grid gap-2 pl-6">{children}</div> : null}
    </section>
  );
}

function ProjectNotesFields({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const gt = useGT();
  const notes = useEnvironmentQuery(claudeProjectNotes({ environmentId, input: { projectId } }));
  const save = useAtomCommand(claudeProjectNotesSave);
  const [draft, setDraft] = useState<ClaudeProjectNotes | null>(null);
  const [saving, setSaving] = useState(false);
  const current = draft ?? { ...EMPTY_NOTES, ...notes.data };
  const memoryLines = current.memory.split("\n").filter((line) => line.trim() !== "").length;
  const saveButton =
    draft === null ? null : (
      <Button
        size="xs"
        className="justify-self-end"
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          const result = await save({ environmentId, input: { projectId, ...current } });
          setSaving(false);
          if (result._tag === "Success") setDraft(null);
          else toastManager.add({ type: "error", title: gt("Could not save the project notes") });
        }}
      >
        <T>Save</T>
      </Button>
    );
  return (
    <>
      <Section title={<T>Instructions</T>} count={current.instructions.trim() === "" ? 0 : 1}>
        <p className="text-muted-foreground text-xs">
          <T>Like a CLAUDE.md: every new thread in this project reads and follows these.</T>
        </p>
        <VoiceTextarea
          ownerKey="project-panel-instructions"
          rows={5}
          value={current.instructions}
          placeholder={gt("For example: use pnpm, keep PRs small, never touch the billing folder.")}
          onValueChange={(instructions) => setDraft({ ...current, instructions })}
        />
      </Section>
      <Section title={<T>Memory</T>} count={memoryLines}>
        <p className="text-muted-foreground text-xs">
          <T>Notes agents write as they work here. Every thread reads them.</T>
        </p>
        <VoiceTextarea
          ownerKey="project-panel-memory"
          rows={6}
          value={current.memory}
          placeholder={gt("Empty so far.")}
          onValueChange={(memory) => setDraft({ ...current, memory })}
        />
      </Section>
      {saveButton}
    </>
  );
}

/** What every thread of the project works from: instructions, memory, and its folders and repos. */
export function ProjectContext({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const groups = useSettingsProjectGroups();
  const member = groups
    .flatMap((group) => group.memberProjects)
    .find((candidate) => candidate.environmentId === environmentId && candidate.id === projectId);
  return (
    <div className="grid content-start gap-4">
      <Button
        size="xs"
        variant="outline"
        className="justify-self-end"
        onClick={() => setSettingsOpen(true)}
      >
        <SettingsIcon />
        <T>Project settings</T>
      </Button>
      {settingsOpen ? (
        <ProjectSettingsDialog
          environmentId={environmentId}
          projectId={projectId}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
      <ProjectNotesFields environmentId={environmentId} projectId={projectId} />
      <Section title={<T>Files</T>}>
        {member && !member.isScratch ? (
          <div className="-ml-6">
            <ProjectRepositoriesSettings members={[member]} />
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            <T>This chat has no project yet.</T>
          </p>
        )}
      </Section>
    </div>
  );
}

export function ProjectContextPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { host } = useHostProject(threadRef);
  if (!host) return null;
  return (
    <div className="h-full overflow-y-auto p-3">
      <ProjectContext environmentId={host.environmentId} projectId={host.projectId} />
    </div>
  );
}
