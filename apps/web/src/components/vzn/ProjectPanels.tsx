import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  ClaudeProjectNotes,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  SettingsIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { claudeProjectNotes, claudeProjectNotesSave } from "../../state/claudeAgents";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { ProjectRepositoriesSettings } from "../settings/ProjectRepositoriesSettings";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { VoiceTextarea } from "./VoiceTextarea";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskTitle } from "./agents";
import {
  SpaceStateDot,
  spaceOfThread,
  useSpaceStateLabels,
  useSpaceEntries,
  useSpaceProjectKeys,
  useSpaceThreadStatus,
} from "./SpaceParts";
import {
  listSpaces,
  SPACE_DONE_TAG,
  SPACE_STATE_ORDER,
  spaceThreadState,
  type Space,
} from "./spaces";
import { EMPTY_NOTES, ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { ProjectMemoryList, useProjectMemory } from "./ProjectMemory";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { SpaceArtifactsList } from "./artifacts/ArtifactParts";
import { useProjectArtifacts } from "./artifacts/useArtifacts";

function ThreadRow({
  thread,
  active,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly active: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { agents } = useAgentWorkspace();
  const { timestampFormat } = usePrimarySettings();
  const setTag = useOrchestrationCommand(threadEnvironment.setTag);
  const status = useSpaceThreadStatus();
  const agent = agentForThread(thread, agents);
  const state = spaceThreadState(thread);
  return (
    <li className="group/row relative">
      <button
        type="button"
        data-active={active}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start hover:bg-muted/50 data-[active=true]:bg-muted"
        onClick={onOpen}
      >
        <SpaceStateDot state={state} />
        {agent ? (
          <AgentFace agent={agent} size={16} />
        ) : (
          <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-sm">{taskTitle(thread)}</span>
          <span className="truncate text-muted-foreground text-xs">{status(thread)}</span>
        </span>
        <span className="shrink-0 text-muted-foreground text-xs group-hover/row:invisible">
          {formatShortTimestamp(thread.updatedAt, timestampFormat)}
        </span>
      </button>
      {state === "idle" || state === "done" ? (
        <Button
          size="xs"
          variant="ghost"
          className="-translate-y-1/2 invisible absolute top-1/2 right-1.5 group-hover/row:visible"
          onClick={() =>
            void setTag({
              environmentId: thread.environmentId,
              input: { threadId: thread.id, tag: SPACE_DONE_TAG, tagged: state !== "done" },
            })
          }
        >
          {state === "done" ? (
            <>
              <RotateCcwIcon />
              {gt("Reopen")}
            </>
          ) : (
            <>
              <CheckIcon />
              {gt("Mark done")}
            </>
          )}
        </Button>
      ) : null}
    </li>
  );
}

/** A Space's threads by what they need: you first, then working, idle and done. */
export function SpaceThreadBoard({
  threads,
  activeThreadId,
  onOpen,
}: {
  readonly threads: Space["threads"];
  readonly activeThreadId?: string | undefined;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const labels = useSpaceStateLabels();
  if (threads.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-muted-foreground text-sm">
        <T>
          Ask the orchestrator something and it opens a thread for each part. They show up here, not
          in your chats.
        </T>
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      {SPACE_STATE_ORDER.map((state) => {
        const rows = threads
          .filter((thread) => spaceThreadState(thread) === state)
          .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        if (rows.length === 0) return null;
        return (
          <section key={state} className="grid gap-0.5">
            <h3
              className={cn(
                "px-2.5 pb-1 font-medium text-2xs uppercase tracking-wide",
                state === "needs-you" ? "text-warning" : "text-muted-foreground",
              )}
            >
              {labels[state]} <span className="tabular-nums">{rows.length}</span>
            </h3>
            <ul className="grid gap-0.5">
              {rows.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  thread={thread}
                  active={thread.id === activeThreadId}
                  onOpen={() => onOpen(thread)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** The Space's threads beside its orchestrator; one opens in the panel with its own composer. */
export function ProjectThreadsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const entries = useSpaceEntries();
  // A Space with no orchestrator yet still has the threads started in its project.
  const threads =
    spaceOfThread(listSpaces(allThreads, spaceProjects), threadRef)?.threads ??
    entries.find(
      (entry) =>
        entry.project.environmentId === threadRef.environmentId &&
        entry.threads.some((thread) => thread.id === threadRef.threadId),
    )?.threads;
  if (!threads) {
    return (
      <p className="px-3 py-6 text-center text-muted-foreground text-sm">
        <T>This chat is not part of a Space.</T>
      </p>
    );
  }
  return (
    <div className="h-full overflow-y-auto p-2">
      <SpaceThreadBoard
        threads={threads}
        activeThreadId={threadRef.threadId}
        onOpen={(thread) =>
          thread.id === threadRef.threadId
            ? undefined
            : useRightPanelStore.getState().openThread(threadRef, thread.id)
        }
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
  const memory = useProjectMemory(environmentId, projectId);
  const current = { ...(draft ?? { ...EMPTY_NOTES, ...notes.data }), memory: memory.memory };
  const memoryLines = memory.memory.split("\n").filter((line) => line.trim() !== "").length;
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
          notes.refresh();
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
        {saveButton}
      </Section>
      <Section title={<T>Memory</T>} count={memoryLines}>
        <p className="text-muted-foreground text-xs">
          <T>Decisions and facts every thread here reads. Saved from chat, or added by you.</T>
        </p>
        <ProjectMemoryList state={memory} />
      </Section>
    </>
  );
}

/** What every thread of the project works from: instructions, memory, and its folders and repos. */
function ArtifactsSection({
  threadRef,
  projectId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
}) {
  const { artifacts } = useProjectArtifacts(threadRef.environmentId, projectId);
  return (
    <Section title={<T>Artifacts</T>} count={artifacts.length}>
      <div className="-ml-2">
        <SpaceArtifactsList
          environmentId={threadRef.environmentId}
          projectId={projectId}
          threadRef={threadRef}
          limit={8}
        />
      </div>
    </Section>
  );
}

export function ProjectContext({
  environmentId,
  projectId,
  threadRef,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Where an opened artifact goes; without one the Artifacts section is left out. */
  readonly threadRef?: ScopedThreadRef;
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
        <T>Settings</T>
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
      {threadRef ? <ArtifactsSection threadRef={threadRef} projectId={projectId} /> : null}
    </div>
  );
}

export function ProjectContextPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const host = allThreads.find(
    (thread) =>
      thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
  );
  if (!host) return null;
  return (
    <div className="h-full overflow-y-auto p-3">
      <ProjectContext
        environmentId={host.environmentId}
        projectId={host.projectId}
        threadRef={threadRef}
      />
    </div>
  );
}
