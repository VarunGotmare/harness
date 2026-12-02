import type { ClaudeProjectNotes, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArchiveIcon, BrainIcon, ChartColumnIcon, SettingsIcon, SlidersIcon } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";

import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { usePrimarySettings } from "../../hooks/useSettings";
import { claudeProjectNotes, claudeProjectNotesSave } from "../../state/claudeAgents";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { ProjectFavicon } from "../ProjectFavicon";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { VoiceTextarea } from "./VoiceTextarea";
import {
  isMemoryEditorDirty,
  memoryLineEditor,
  type MemoryEditorState,
  type MemoryEntry,
  ProjectMemoryList,
  useProjectMemory,
} from "./ProjectMemory";
import { isCoordinatorThread, modelLabel, taskState, type TaskState } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";

const ProjectIconPickerDialog = lazy(() =>
  import("../settings/ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

const CLAUDE_INSTANCE_ID = "claudeAgent";
const TABS = ["general", "memory", "usage", "advanced"] as const;
type Tab = (typeof TABS)[number];
export const EMPTY_NOTES: ClaudeProjectNotes = {
  instructions: "",
  memory: "",
  goal: "",
  autoMemory: true,
  confirmMemory: true,
  coordinatorModel: "",
  threadModel: "",
};

function Field({
  title,
  description,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="font-medium text-sm">{title}</div>
      {description ? <p className="text-muted-foreground text-xs">{description}</p> : null}
      {children}
    </div>
  );
}

function ModelSelect({
  label,
  value,
  models,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const known = models.some((model) => model.slug === value);
  return (
    <Select value={value} onValueChange={(next) => onChange(typeof next === "string" ? next : "")}>
      <SelectTrigger size="sm" aria-label={label} className="w-full sm:w-64">
        <SelectValue>
          {value === ""
            ? gt("Agent's own model")
            : (models.find((model) => model.slug === value)?.name ?? modelLabel(value))}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value="">
          <T>Agent's own model</T>
        </SelectItem>
        {models.map((model) => (
          <SelectItem key={model.slug} hideIndicator value={model.slug}>
            {model.name}
          </SelectItem>
        ))}
        {value !== "" && !known ? (
          <SelectItem hideIndicator value={value}>
            {modelLabel(value)}
          </SelectItem>
        ) : null}
      </SelectPopup>
    </Select>
  );
}

/** Claude-style project settings: General, Memory, Usage, and Advanced for everything else. */
export function ProjectSettingsDialog({
  environmentId,
  projectId,
  memoryEntry,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Opens on Memory with this entry marked, or open for editing. */
  readonly memoryEntry?: MemoryEntry & { readonly edit: boolean };
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { timestampFormat } = usePrimarySettings();
  const [tab, setTab] = useState<Tab>(memoryEntry ? "memory" : "general");
  const [memoryEditor, setMemoryEditor] = useState<MemoryEditorState | null>(() =>
    memoryEntry?.edit ? memoryLineEditor(memoryEntry) : null,
  );
  const [addingMemory, setAddingMemory] = useState("");
  const [marked, setMarked] = useState<MemoryEntry | null>(memoryEntry ?? null);
  // What the reader was about to do when unsaved changes stopped them.
  const [leaving, setLeaving] = useState<{ readonly go: () => void } | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<ClaudeProjectNotes | null>(null);
  const groups = useSettingsProjectGroups();
  const group = groups.find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
    ),
  );
  const member = group?.memberProjects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const notes = useEnvironmentQuery(claudeProjectNotes({ environmentId, input: { projectId } }));
  const projectMemory = useProjectMemory(environmentId, projectId);
  const saveNotes = useAtomCommand(claudeProjectNotesSave);
  const updateThread = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const models =
    providers.find((provider) => provider.instanceId === CLAUDE_INSTANCE_ID)?.models ?? [];
  const { allThreads } = useAgentWorkspace();
  const threads = allThreads.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.projectId === projectId &&
      thread.archivedAt === null,
  );
  const coordinator = threads.find(isCoordinatorThread);
  const members = group?.memberProjects ?? [];
  const removeProject = useRemoveProjectMembers({
    displayName: group?.displayName ?? "",
    groupMembers: members,
    allMembers: members,
    hasOtherMembers: false,
    onRemovedAll: () => {
      onClose();
      void navigate({ to: "/agent-projects" });
    },
  });

  if (!group || !member) return null;
  // Memory saves on its own, so a settings draft never brings back a line the user forgot.
  const current = { ...(draft ?? { ...EMPTY_NOTES, ...notes.data }), memory: projectMemory.memory };
  const edit = (patch: Partial<ClaudeProjectNotes>) => setDraft({ ...current, ...patch });

  const save = async () => {
    setSaving(true);
    const result = await saveNotes({
      environmentId,
      input: { projectId, ...current, keepMemory: true },
    });
    notes.refresh();
    if (
      result._tag === "Success" &&
      coordinator &&
      current.coordinatorModel !== "" &&
      current.coordinatorModel !== coordinator.modelSelection.model
    ) {
      await updateThread({
        environmentId,
        input: {
          threadId: coordinator.id,
          modelSelection: {
            instanceId: coordinator.modelSelection.instanceId,
            model: current.coordinatorModel,
          },
        },
      });
    }
    setSaving(false);
    if (result._tag === "Success") setDraft(null);
    else toastManager.add({ type: "error", title: gt("Could not save the project settings") });
  };

  const memoryDirty = isMemoryEditorDirty(memoryEditor);
  /** Runs `go`, or first asks when it would drop unsaved text. */
  const leave = (dirty: boolean, go: () => void) => (dirty ? setLeaving({ go }) : go());
  const openMemoryEditor = (next: MemoryEditorState) =>
    leave(memoryDirty, () => {
      setMemoryEditor(next);
      setMarked(next.kind === "line" ? { line: next.line, index: next.index } : null);
    });
  const closeMemoryEditor = () => {
    setMemoryEditor(null);
    // The edited row is gone from the page with its field, so the dialog keeps the focus.
    popupRef.current?.focus();
  };
  const cancelMemoryEditor = () => leave(memoryDirty, closeMemoryEditor);
  const requestClose = (reason: string) => {
    if (leaving) {
      if (reason === "escape-key") setLeaving(null);
      return;
    }
    // Escape leaves the editor first, then the dialog.
    if (reason === "escape-key" && tab === "memory" && memoryEditor !== null) cancelMemoryEditor();
    else leave(memoryDirty || addingMemory.trim() !== "" || draft !== null, onClose);
  };

  const rename = (value: string) => {
    const title = value.trim();
    if (title === "" || title === group.displayName) return;
    void updateProjectGroup(members, { title }, gt("Failed to rename project"));
  };

  const tabLabel: Record<Tab, { label: string; icon: ReactNode }> = {
    general: { label: gt("General"), icon: <SettingsIcon /> },
    memory: { label: gt("Memory"), icon: <BrainIcon /> },
    usage: { label: gt("Usage"), icon: <ChartColumnIcon /> },
    advanced: { label: gt("Advanced"), icon: <SlidersIcon /> },
  };

  const counts = new Map<TaskState, number>();
  const byModel = new Map<string, number>();
  for (const thread of threads) {
    const state = taskState(thread);
    counts.set(state, (counts.get(state) ?? 0) + 1);
    const model = modelLabel(thread.modelSelection.model);
    byModel.set(model, (byModel.get(model) ?? 0) + 1);
  }
  const lastActivity = threads.reduce<string | null>(
    (latest, thread) => (latest === null || thread.updatedAt > latest ? thread.updatedAt : latest),
    null,
  );
  const memoryLines = current.memory.split("\n").filter((line) => line.trim() !== "").length;

  const general = (
    <div className="grid gap-5">
      <Field title={<T>Name and icon</T>}>
        <div className="flex items-center gap-2">
          <Button
            size="icon"
            variant="outline"
            aria-label={gt("Choose a project icon")}
            onClick={() => setIconPickerOpen(true)}
          >
            <ProjectFavicon project={group} className="size-5" />
          </Button>
          <Input
            key={group.displayName}
            size="sm"
            aria-label={gt("Project name")}
            defaultValue={group.displayName}
            onBlur={(event) => rename(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </div>
      </Field>
      <Field
        title={<T>Goal</T>}
        description={<T>What this project is for. Every thread reads it before it starts.</T>}
      >
        <VoiceTextarea
          ownerKey="project-goal"
          rows={3}
          value={current.goal}
          placeholder={gt("For example: ship the v2 landing page by Friday.")}
          onValueChange={(goal) => edit({ goal })}
        />
      </Field>
      <Field
        title={<T>Coordinator model</T>}
        description={<T>The model for this project's main chat, which plans and hands out work.</T>}
      >
        <ModelSelect
          label={gt("Coordinator model")}
          value={current.coordinatorModel}
          models={models}
          onChange={(coordinatorModel) => edit({ coordinatorModel })}
        />
      </Field>
      <Field
        title={<T>Thread model</T>}
        description={
          <T>The model for threads the coordinator opens, unless you ask for another.</T>
        }
      >
        <ModelSelect
          label={gt("Thread model")}
          value={current.threadModel}
          models={models}
          onChange={(threadModel) => edit({ threadModel })}
        />
      </Field>
      <div className="grid gap-2 border-t pt-4">
        {canOrganizeProjectGroup(members) ? (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-muted-foreground text-xs">
              {group.archived ? (
                <T>Archived. Threads and files are kept.</T>
              ) : (
                <T>Archive hides the project. Threads and files are kept.</T>
              )}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void updateProjectGroup(
                  members,
                  { archived: !group.archived },
                  group.archived
                    ? gt("Failed to unarchive project")
                    : gt("Failed to archive project"),
                )
              }
            >
              <ArchiveIcon />
              {group.archived ? (
                <T>Unarchive</T>
              ) : (
                gt("Archive", { $context: "verb, archives a project" })
              )}
            </Button>
          </div>
        ) : null}
        <div className="flex items-center gap-3">
          <p className="flex-1 text-muted-foreground text-xs">
            <T>Delete removes the project and its threads from VZN. Files on disk stay.</T>
          </p>
          <Button
            size="sm"
            variant="destructive-outline"
            onClick={() => void removeProject(members)}
          >
            <T>Delete project</T>
          </Button>
        </div>
      </div>
    </div>
  );

  const memory = (
    <div className="grid gap-5">
      <Field
        title={<T>Instructions</T>}
        description={
          <T>Like a CLAUDE.md: every new thread in this project reads and follows these.</T>
        }
      >
        <VoiceTextarea
          ownerKey="project-instructions"
          rows={6}
          value={current.instructions}
          placeholder={gt("For example: use pnpm, keep PRs small, never touch the billing folder.")}
          onValueChange={(instructions) => edit({ instructions })}
        />
      </Field>
      <div className="flex items-center gap-3">
        <div className="grid flex-1 gap-1">
          <div className="font-medium text-sm">
            <T>Auto memory</T>
          </div>
          <p className="text-muted-foreground text-xs">
            <T>
              Agents save lasting facts they learn here, such as decisions and where things live, so
              later threads don't ask again.
            </T>
          </p>
        </div>
        <Switch
          checked={current.autoMemory}
          aria-label={gt("Auto memory")}
          onCheckedChange={(checked) => edit({ autoMemory: Boolean(checked) })}
        />
      </div>
      {current.autoMemory ? (
        <div className="flex items-center gap-3">
          <div className="grid flex-1 gap-1">
            <div className="font-medium text-sm">
              <T>Ask before saving</T>
            </div>
            <p className="text-muted-foreground text-xs">
              <T>
                Agents suggest each decision as a card in chat, and nothing is saved until you press
                Save. Off, they write memory themselves.
              </T>
            </p>
          </div>
          <Switch
            checked={current.confirmMemory}
            aria-label={gt("Ask before saving")}
            onCheckedChange={(checked) => edit({ confirmMemory: Boolean(checked) })}
          />
        </div>
      ) : null}
      <Field
        title={<T>Saved memory</T>}
        description={gt(
          "{count, plural, one {# line in memory.md. Every thread reads it.} other {# lines in memory.md. Every thread reads it.}}",
          { count: memoryLines },
        )}
      >
        <ProjectMemoryList
          state={projectMemory}
          editor={memoryEditor}
          adding={addingMemory}
          onAddingChange={setAddingMemory}
          selected={marked}
          onEditorChange={setMemoryEditor}
          onEditorOpen={openMemoryEditor}
          onEditorClose={closeMemoryEditor}
          onEditorCancel={cancelMemoryEditor}
        />
      </Field>
    </div>
  );

  const stat = (label: ReactNode, value: number) => (
    <div className="grid gap-0.5 rounded-lg border bg-muted/30 px-3 py-2">
      <span className="font-semibold text-lg tabular-nums">{value}</span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
  const usage = (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stat(<T>Threads</T>, threads.length)}
        {stat(<T>Working</T>, (counts.get("running") ?? 0) + (counts.get("queued") ?? 0))}
        {stat(<T>Need you</T>, counts.get("needs-you") ?? 0)}
        {stat(<T>In review</T>, (counts.get("review") ?? 0) + (counts.get("failed") ?? 0))}
      </div>
      <Field title={<T>Threads by model</T>}>
        {byModel.size === 0 ? (
          <p className="text-muted-foreground text-xs">
            <T>No threads yet.</T>
          </p>
        ) : (
          <ul className="grid gap-1">
            {[...byModel].map(([model, count]) => (
              <li key={model} className="flex items-center justify-between text-sm">
                <span>{model}</span>
                <span className="text-muted-foreground tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </Field>
      <div className="flex items-center gap-3 border-t pt-4">
        <p className="flex-1 text-muted-foreground text-xs">
          {lastActivity ? (
            <T>
              Last activity <Var>{formatShortTimestamp(lastActivity, timestampFormat)}</Var>. Plan
              limits are shared across projects.
            </T>
          ) : (
            <T>Plan limits are shared across projects.</T>
          )}
        </p>
        <Button size="sm" variant="outline" render={<Link to="/usage" />} onClick={onClose}>
          <T>Plan usage</T>
        </Button>
      </div>
    </div>
  );

  const advanced = (
    <div className="grid gap-5">
      <Field title={<T>Folders</T>}>
        <ul className="grid gap-1">
          {members.map((candidate) => (
            <li
              key={candidate.physicalProjectKey}
              className="truncate font-mono text-muted-foreground text-xs"
            >
              {candidate.workspaceRoot}
            </li>
          ))}
        </ul>
      </Field>
      <Field
        title={<T>All project settings</T>}
        description={<T>Checkouts, worktrees, actions, default model and the rest.</T>}
      >
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          render={<Link to="/projects/$projectKey" params={{ projectKey: group.projectKey }} />}
          onClick={onClose}
        >
          <T>Open project settings</T>
        </Button>
      </Field>
    </div>
  );

  const body: Record<Tab, ReactNode> = { general, memory, usage, advanced };
  const dirty = draft !== null;

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        // Closing is this component's call: the parent unmounts it once nothing would be lost.
        details.cancel();
        requestClose(details.reason);
      }}
    >
      <DialogPopup
        ref={popupRef}
        className="w-full sm:max-w-3xl"
        {...(memoryEntry
          ? {
              initialFocus: () =>
                popupRef.current?.querySelector<HTMLElement>(
                  "[data-memory-editor] textarea, [data-memory-selected] [data-memory-edit]",
                ) ?? true,
            }
          : {})}
      >
        <div className="grid grid-cols-1 sm:h-[34rem] sm:grid-cols-[11rem_minmax(0,1fr)]">
          <nav className="flex min-w-0 gap-1 me-12 overflow-x-auto p-3 sm:me-0 sm:flex-col sm:border-e">
            <DialogTitle className="sr-only">
              <T>Project settings</T>
            </DialogTitle>
            <p className="mx-2 mb-2 hidden font-medium text-muted-foreground text-xs sm:block">
              <T>Project settings</T>
            </p>
            {TABS.map((key) => (
              <button
                key={key}
                type="button"
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground ${
                  tab === key ? "bg-muted font-medium" : "hover:bg-muted/50"
                }`}
                onClick={() => setTab(key)}
              >
                {tabLabel[key].icon}
                {tabLabel[key].label}
              </button>
            ))}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-col border-t sm:border-t-0">
            {/* Outside the scroller, so the close button never sits on top of scrolled content. */}
            <h3 className="px-5 pt-5 pb-3 font-semibold text-base">{tabLabel[tab].label}</h3>
            <div className="grid max-h-[70vh] min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 pt-1 pb-5 sm:max-h-none">
              {body[tab]}
            </div>
            {leaving ? (
              <div
                role="alertdialog"
                aria-label={gt("Unsaved changes")}
                className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3"
              >
                <p className="min-w-0 flex-1 text-sm">
                  <T>You have unsaved changes.</T>
                </p>
                <Button autoFocus size="sm" variant="ghost" onClick={() => setLeaving(null)}>
                  <T>Keep editing</T>
                </Button>
                <Button
                  size="sm"
                  variant="destructive-outline"
                  onClick={() => {
                    setLeaving(null);
                    leaving.go();
                  }}
                >
                  <T>Discard</T>
                </Button>
              </div>
            ) : dirty ? (
              <div className="flex justify-end gap-2 border-t px-5 py-3">
                <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                  <T>Discard</T>
                </Button>
                <Button size="sm" disabled={saving} onClick={() => void save()}>
                  <T>Save</T>
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </DialogPopup>
      {iconPickerOpen ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={group.projectIcon ?? null}
            projectName={group.title}
            open
            onOpenChange={setIconPickerOpen}
            onSelect={(icon) =>
              void updateProjectGroup(
                members,
                { faviconPath: null, projectIcon: icon },
                gt("Failed to update project icon"),
              )
            }
          />
        </Suspense>
      ) : null}
    </Dialog>
  );
}
