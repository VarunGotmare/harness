import { BanIcon } from "lucide-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ClaudeAgentDefinition } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { CalendarDaysIcon, EyeIcon, KanbanIcon, ListIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { isElectron } from "~/env";
import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { VoiceTextarea } from "./VoiceTextarea";
import { AgentFace } from "./AgentFace";
import {
  AGENT_COLORS,
  AGENT_STATE_TONE,
  ACCESSORY_IDS,
  FACE_IDS,
  SHAPE_IDS,
  PERMISSION_MODES,
  renameInPrompt,
  toVznAgent,
  type AgentColor,
  type AgentState,
  type PermissionModeId,
  type TaskState,
  type VznAgent,
} from "./agents";
import { backgroundHint } from "./lanes";
import { CharacterPicker, type CustomFaces } from "./portraits/CharacterPicker";
import { SidekickRosterEditor } from "./sidekicks/SidekickRosterEditor";
import { characterSkin } from "./portraits/characters";
import { getVznPrefs } from "./vznPrefs";

export function VznPage({
  title,
  subtitle,
  actions,
  children,
  fullWidth = false,
}: {
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  /** Boards and calendars use the whole width instead of a reading column. */
  readonly fullWidth?: boolean;
}) {
  // A phone has no room beside the title, so the actions get their own scrolling row.
  const phone = useMediaQuery("max-sm");
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader
        electron={isElectron}
        className={phone && actions ? undefined : "border-b"}
      >
        <WorkspaceBreadcrumb ariaLabel={title} className="min-w-0 flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{title}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {phone ? null : actions}
      </WorkspacePageHeader>
      {phone && actions ? (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-4 pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
          {actions}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
        <WorkspacePageContainer width="wide" className={fullWidth ? "max-w-none" : undefined}>
          {subtitle ? <p className="text-muted-foreground text-sm">{subtitle}</p> : null}
          {children}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

/** List, board and calendar are three views of the same tasks. */
export function TaskViewSwitch({ current }: { readonly current: "list" | "board" | "calendar" }) {
  const gt = useGT();
  const views = [
    { id: "list", to: "/tasks", label: gt("List"), icon: ListIcon },
    { id: "board", to: "/board", label: gt("Board"), icon: KanbanIcon },
    { id: "calendar", to: "/calendar", label: gt("Calendar"), icon: CalendarDaysIcon },
  ] as const;
  return (
    <nav aria-label={gt("Task views")} className="flex rounded-lg border p-0.5">
      {views.map((view) => (
        <Link
          key={view.id}
          to={view.to}
          aria-current={view.id === current ? "page" : undefined}
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs transition-colors hover:text-foreground",
            view.id === current && "bg-accent text-foreground",
          )}
        >
          <view.icon className="size-3.5" />
          {view.label}
        </Link>
      ))}
    </nav>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {children}
      </h2>
      {action}
    </div>
  );
}

export function useAgentStateLabel() {
  const gt = useGT();
  return (state: AgentState) =>
    ({
      working: gt("Working"),
      "needs-you": gt("Needs you"),
      blocked: gt("Blocked"),
      idle: gt("Idle"),
    })[state];
}

export function AgentStateLabel({ state }: { readonly state: AgentState }) {
  const label = useAgentStateLabel();
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: AGENT_STATE_TONE[state] }}
      />
      {label(state)}
    </span>
  );
}

const TASK_TONE: Record<TaskState, string> = {
  running: "text-amber-400",
  queued: "text-muted-foreground",
  "needs-you": "text-orange-400",
  failed: "text-red-400",
  review: "text-violet-400",
  finished: "text-muted-foreground",
};

export function TaskStateLabel({ state }: { readonly state: TaskState }) {
  const gt = useGT();
  const label = {
    running: gt("Running"),
    queued: gt("Queued"),
    "needs-you": gt("Needs you"),
    failed: gt("Failed"),
    review: gt("In review"),
    finished: gt("Finished"),
  }[state];
  return <span className={cn("shrink-0 text-xs", TASK_TONE[state])}>{label}</span>;
}

/** What an In review thread still watches once its run ended, e.g. its pull request. */
export function BackgroundHintLabel({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const hint = backgroundHint(thread);
  if (hint === null) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
      <EyeIcon className="size-3 shrink-0" />
      <span className="truncate">
        {hint === "pull-request" ? gt("Watching PR") : gt("Waiting on background work")}
      </span>
    </span>
  );
}

const projectKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
  `${project.environmentId}:${project.id}`;

export function ProjectSelect({
  projects,
  value,
  onChange,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly value: EnvironmentProject | undefined;
  readonly onChange: (project: EnvironmentProject) => void;
}) {
  const gt = useGT();
  return (
    <Select
      value={value ? projectKey(value) : null}
      onValueChange={(key) => {
        const next = projects.find((project) => projectKey(project) === key);
        if (next) onChange(next);
      }}
    >
      <SelectTrigger
        aria-label={gt("Project")}
        size="compact"
        variant="ghost"
        className="w-auto min-w-0"
      >
        <SelectValue>{value?.title ?? gt("Pick a project")}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {projects.map((project) => (
          <SelectItem key={projectKey(project)} value={projectKey(project)}>
            {project.title}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function NewTaskDialog({
  open,
  onOpenChange,
  agents,
  busy,
  initialAgent,
  projects,
  onStart,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly busy?: ReadonlySet<string>;
  readonly initialAgent?: VznAgent;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onStart: (
    agent: VznAgent,
    task: string,
    project: EnvironmentProject,
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const [task, setTask] = useState("");
  const [agentName, setAgentName] = useState<string | null>(null);
  const [project, setProject] = useState<EnvironmentProject | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const agent = agents.find((a) => a.name === (agentName ?? initialAgent?.name)) ?? agents[0];
  const target = project ?? projects[0];
  const canStart = task.trim().length > 0 && agent !== undefined && target !== undefined;

  const start = async (text = task) => {
    if (agent === undefined || target === undefined || !text.trim() || starting) return;
    setStarting(true);
    // The React Compiler cannot compile try/finally without catch.
    const started = await onStart(agent, text.trim(), target).finally(() => setStarting(false));
    if (started) {
      setTask("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setAgentName(null);
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>New task</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Describe the outcome. The agent plans the steps and asks before anything irreversible.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            <VoiceTextarea
              ownerKey="new-task"
              aria-label={gt("Task")}
              placeholder={gt("Audit the pricing page for accessibility issues")}
              value={task}
              onValueChange={setTask}
              onSend={(text) => void start(text)}
              autoFocus
            />
            <div className="grid gap-2">
              <span className="font-medium text-muted-foreground text-xs">
                <T>Assign to</T>
              </span>
              <div className="grid grid-cols-3 gap-2">
                {agents.map((candidate) => (
                  <button
                    key={candidate.name}
                    type="button"
                    onClick={() => setAgentName(candidate.name)}
                    aria-pressed={candidate.name === agent?.name}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent",
                      candidate.name === agent?.name && "border-primary bg-accent",
                    )}
                  >
                    <AgentFace agent={candidate} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{candidate.label}</span>
                      <span className="block truncate text-muted-foreground text-xs">
                        {busy?.has(candidate.name) ? gt("Busy") : (candidate.role ?? "")}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter className="items-center sm:justify-between">
          <ProjectSelect projects={projects} value={target} onChange={setProject} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              <T>Cancel</T>
            </Button>
            <Button disabled={!canStart || starting} onClick={() => void start()}>
              <T>
                Assign to <Var>{agent?.label ?? ""}</Var>
              </T>
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const MODEL_OPTIONS = ["inherit", "opus", "sonnet", "haiku"] as const;

function emptyAgent(): ClaudeAgentDefinition {
  const prefs = getVznPrefs();
  return {
    name: "",
    description: "",
    prompt: "",
    color: "blue",
    face: "smile",
    model: prefs.defaultModel,
    permissionMode: prefs.defaultPermission,
  };
}

const toSlug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

/** Edits one Claude Code agent file: its name, face, colour, role, model, permissions and prompt. */
export function AgentEditorDialog({
  open,
  onOpenChange,
  agent,
  directory,
  sharedWithInstalledApp,
  customFaces,
  onApplyStyleToCrew,
  onSave,
  onRemove,
  crew = [],
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly agent: VznAgent | null;
  /** The rest of the crew, whose names sidekicks must not take. */
  readonly crew?: ReadonlyArray<VznAgent>;
  readonly directory: string | null;
  readonly sharedWithInstalledApp: boolean;
  readonly customFaces: CustomFaces;
  readonly onApplyStyleToCrew: (styleId: string) => Promise<void>;
  readonly onSave: (agent: ClaudeAgentDefinition, previousName?: string) => Promise<boolean>;
  readonly onRemove: (name: string) => Promise<void>;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<ClaudeAgentDefinition>(() => {
    if (!agent) {
      const fresh = emptyAgent();
      return customFaces.crewStyle ? { ...fresh, faceStyle: customFaces.crewStyle } : fresh;
    }
    const {
      filePath: _filePath,
      label: _label,
      hex: _hex,
      faceId,
      shapeId,
      accessoryId,
      character,
      portraitSpec: _portraitSpec,
      ...definition
    } = agent;
    return { ...definition, face: character?.id ?? faceId, shape: shapeId, accessory: accessoryId };
  });
  const [faceMode, setFaceMode] = useState<"character" | "buddy">(() =>
    agent && !agent.portraitSpec ? "buddy" : "character",
  );
  const [saving, setSaving] = useState(false);
  const preview = toVznAgent(
    { ...draft, name: draft.name || "agent", filePath: "" },
    customFaces.styles,
  );
  const set = (patch: Partial<ClaudeAgentDefinition>) =>
    setDraft((prev) => ({ ...prev, ...patch }));
  const valid =
    /^[a-z0-9][a-z0-9-]*$/.test(draft.name) &&
    draft.description.trim().length > 0 &&
    draft.prompt.trim().length > 0;
  const permissionLabel: Record<PermissionModeId, string> = {
    default: gt("Ask first"),
    acceptEdits: gt("Safe actions"),
    bypassPermissions: gt("Full"),
  };

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    const saved = await onSave(draft, agent?.name).finally(() => setSaving(false));
    if (saved) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {agent ? gt("Edit {name}", { name: agent.label }) : gt("New agent")}
          </DialogTitle>
          <DialogDescription>
            {directory ? (
              <T>
                Saved as a Claude Code subagent in <Var>{directory}</Var>. Claude Code and VZN both
                use it.
              </T>
            ) : (
              <T>Saved as a Claude Code subagent. Claude Code and VZN both use it.</T>
            )}
            {sharedWithInstalledApp ? (
              <span className="mt-1 block text-warning-foreground">
                <T>
                  This is a dev or test copy of VZN, but it shares this folder with your installed
                  VZN. Saving or removing an agent here changes your real crew too.
                </T>
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            <div className="flex items-start gap-4">
              <div className="grid justify-items-center gap-1.5 rounded-xl border bg-card p-3">
                <AgentFace agent={preview} size={64} animated />
                <span className="font-medium text-sm">{preview.label}</span>
              </div>
              <div className="grid min-w-0 flex-1 gap-3">
                <label className="grid gap-1 text-xs">
                  <span className="text-muted-foreground">
                    <T>Name</T>
                  </span>
                  <Input
                    value={draft.name}
                    placeholder="batman"
                    onChange={(event) => set({ name: toSlug(event.target.value) })}
                  />
                </label>
                <label className="grid gap-1 text-xs">
                  <span className="text-muted-foreground">
                    <T>Role</T>
                  </span>
                  <Input
                    value={draft.role ?? ""}
                    placeholder={gt("Researcher")}
                    onChange={(event) => set({ role: event.target.value })}
                  />
                </label>
              </div>
            </div>
            <div className="grid gap-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  <T>Face</T>
                </span>
                <ToggleGroup
                  aria-label={gt("Kind of face")}
                  value={[faceMode]}
                  onValueChange={(value) => {
                    const next = value[0] as "character" | "buddy" | undefined;
                    if (!next) return;
                    setFaceMode(next);
                    if (next === "buddy") {
                      const { portrait: _portrait, ...rest } = draft;
                      setDraft({ ...rest, face: preview.faceId });
                    }
                  }}
                  variant="segmented"
                >
                  <Toggle value="character">{gt("Character")}</Toggle>
                  <Toggle value="buddy">{gt("Pixel buddy")}</Toggle>
                </ToggleGroup>
              </div>
              {faceMode === "character" ? (
                <CharacterPicker
                  selectedId={draft.portrait ? undefined : characterSkin(draft.face)?.id}
                  selectedPortrait={draft.portrait}
                  previewSpec={preview.portraitSpec}
                  styleId={draft.faceStyle}
                  customFaces={customFaces}
                  onPickStyle={(faceStyle) => set({ faceStyle })}
                  onApplyStyleToCrew={async (faceStyle) => {
                    set({ faceStyle });
                    await onApplyStyleToCrew(faceStyle);
                  }}
                  onPick={(skin) => {
                    const { portrait: _portrait, ...rest } = draft;
                    // A crew member takes the name of the character they become.
                    setDraft({
                      ...rest,
                      face: skin.id,
                      name: skin.id,
                      prompt: renameInPrompt(draft.prompt, [draft.name, preview.label], skin.name),
                    });
                  }}
                  onPickCustom={(face) =>
                    setDraft({
                      ...draft,
                      portrait: face.portrait,
                      name: face.id,
                      prompt: renameInPrompt(draft.prompt, [draft.name, preview.label], face.name),
                    })
                  }
                />
              ) : null}
            </div>
            {faceMode === "buddy" ? (
              <>
                <div className="grid gap-1.5 text-xs">
                  <span className="text-muted-foreground">
                    <T>Face</T>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {FACE_IDS.map((face) => (
                      <button
                        key={face}
                        type="button"
                        aria-label={face}
                        aria-pressed={preview.faceId === face}
                        onClick={() => set({ face })}
                        className={cn(
                          "cursor-pointer rounded-lg border p-1.5 transition-colors hover:bg-accent",
                          preview.faceId === face && "border-primary bg-accent",
                        )}
                      >
                        <AgentFace
                          agent={{ hex: preview.hex, faceId: face, shapeId: preview.shapeId }}
                          size={24}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1.5 text-xs">
                  <span className="text-muted-foreground">
                    <T>Shape</T>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SHAPE_IDS.map((shape) => (
                      <button
                        key={shape}
                        type="button"
                        aria-label={shape}
                        aria-pressed={preview.shapeId === shape}
                        onClick={() => set({ shape })}
                        className={cn(
                          "cursor-pointer rounded-lg border p-1.5 transition-colors hover:bg-accent",
                          preview.shapeId === shape && "border-primary bg-accent",
                        )}
                      >
                        <AgentFace
                          agent={{ hex: preview.hex, faceId: preview.faceId, shapeId: shape }}
                          size={24}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1.5 text-xs">
                  <span className="text-muted-foreground">
                    <T>Accessory</T>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ACCESSORY_IDS.map((accessory) => (
                      <button
                        key={accessory}
                        type="button"
                        aria-label={accessory}
                        aria-pressed={preview.accessoryId === accessory}
                        onClick={() => set({ accessory })}
                        className={cn(
                          "flex size-10 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:bg-accent",
                          preview.accessoryId === accessory && "border-primary bg-accent",
                        )}
                      >
                        {accessory === "none" ? (
                          <BanIcon className="size-4 text-muted-foreground" />
                        ) : (
                          <AgentFace agent={{ ...preview, accessoryId: accessory }} size={30} />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
            <div className="grid gap-1.5 text-xs">
              <span className="text-muted-foreground">
                <T>Colour</T>
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(AGENT_COLORS) as AgentColor[]).map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    aria-pressed={draft.color === color}
                    onClick={() => set({ color })}
                    className={cn(
                      "size-7 cursor-pointer rounded-md border-2 border-transparent",
                      draft.color === color && "border-foreground",
                    )}
                    style={{ backgroundColor: AGENT_COLORS[color] }}
                  />
                ))}
              </div>
            </div>
            <SidekickRosterEditor
              agent={preview}
              crew={crew}
              customFaces={customFaces}
              onChange={(sidekicks) => set({ sidekicks })}
            />
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">
                <T>When to use it</T>
              </span>
              <Input
                value={draft.description}
                placeholder={gt("Researches the web and docs before work starts.")}
                onChange={(event) => set({ description: event.target.value })}
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">
                <T>Instructions</T>
              </span>
              <VoiceTextarea
                ownerKey={`agent-prompt:${draft.name}`}
                size="sm"
                value={draft.prompt}
                placeholder={gt("Your name in VZN is Batman, and you are a researcher…")}
                onValueChange={(prompt) => set({ prompt })}
              />
            </label>
            <label className="grid gap-1.5 text-xs">
              <span className="text-muted-foreground">
                <T>Tools</T>
              </span>
              <Input
                size="sm"
                value={draft.tools ?? ""}
                placeholder={gt("All tools, or a list like Read, Grep, WebSearch")}
                onChange={(event) => set({ tools: event.target.value || undefined })}
              />
            </label>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-xs">
              <div className="grid gap-1.5">
                <span className="text-muted-foreground">
                  <T>Model</T>
                </span>
                <ToggleGroup
                  aria-label={gt("Model")}
                  variant="segmented"
                  value={[draft.model ?? "inherit"]}
                  onValueChange={(next) => {
                    if (next[0]) set({ model: next[0] === "inherit" ? undefined : next[0] });
                  }}
                >
                  {MODEL_OPTIONS.map((model) => (
                    <Toggle key={model} value={model}>
                      {model === "inherit"
                        ? gt("Default")
                        : model[0]!.toUpperCase() + model.slice(1)}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              <div className="grid gap-1.5">
                <span className="text-muted-foreground">
                  <T>Permissions</T>
                </span>
                <ToggleGroup
                  aria-label={gt("Permissions")}
                  variant="segmented"
                  value={[draft.permissionMode ?? "bypassPermissions"]}
                  onValueChange={(next) => {
                    if (next[0]) set({ permissionMode: next[0] });
                  }}
                >
                  {PERMISSION_MODES.map((mode) => (
                    <Toggle key={mode} value={mode}>
                      {permissionLabel[mode]}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              <label className="flex items-center gap-2 self-end pb-1.5">
                <Switch checked={draft.lead === true} onCheckedChange={(lead) => set({ lead })} />
                <span>
                  <T>Lead agent</T>
                </span>
              </label>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter className="items-center sm:justify-between">
          {agent ? (
            <Button
              variant="destructive-outline"
              onClick={async () => {
                const message = gt("Delete {name}? This removes {path}.", {
                  name: agent.label,
                  path: agent.filePath,
                });
                const confirmed =
                  (await requestConfirmDialog(message, { variant: "destructive" })) ?? false;
                if (!confirmed) return;
                await onRemove(agent.name);
                onOpenChange(false);
              }}
            >
              <T>Delete</T>
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              <T>Cancel</T>
            </Button>
            <Button disabled={!valid || saving} onClick={() => void save()}>
              <T>Save</T>
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
