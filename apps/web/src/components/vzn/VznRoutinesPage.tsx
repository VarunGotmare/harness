import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  ProviderInstanceId,
  type ProjectId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, Var } from "gt-react";
import {
  CalendarDaysIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RepeatIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { usePaginatedBranches } from "../../state/queries";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { scheduleLabel, weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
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
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { VoiceTextarea } from "./VoiceTextarea";
import { AgentFace } from "./AgentFace";
import { agentModel, agentRuntimeMode, type VznAgent } from "./agents";
import {
  intervalHours,
  routineAgent,
  routineDraftFromSchedule,
  routineName,
  routineTitle,
  scheduleFromRoutineDraft,
  type RoutineCadence,
  type RoutineScheduleDraft,
  whenLabel,
} from "./routines";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useRoutines } from "./useRoutines";
import { ProjectSelect, VznPage } from "./VznParts";

const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");

/** A routine the dialog opens with: an existing one to edit, or a starter to fill in. */
export type RoutineSeed =
  | { readonly kind: "edit"; readonly task: ScheduledTask }
  | {
      readonly kind: "new";
      readonly name?: string;
      readonly prompt?: string;
      readonly agentName?: string;
      readonly schedule?: ScheduledTask["schedule"];
    };

export function VznRoutinesPage() {
  const gt = useGT();
  const workspace = useAgentWorkspace();
  const routines = useRoutines();
  const { agents } = workspace;
  // Routines live on the primary environment, so they run in its projects.
  const projects = workspace.projects.filter(
    (project) => project.environmentId === routines.environmentId,
  );
  const [seed, setSeed] = useState<RoutineSeed | null>(null);
  const active = routines.routines.filter((task) => task.enabled).length;
  const starters = useRoutineStarters();

  return (
    <VznPage
      title={gt("Routines")}
      subtitle={
        <T>
          <Var>{routines.routines.length}</Var> routines · <Var>{active}</Var> on. Each run starts a
          task for its agent.
        </T>
      }
      actions={
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" render={<Link to="/calendar" />}>
            <CalendarDaysIcon />
            <T>Calendar</T>
          </Button>
          <Button
            size="sm"
            disabled={agents.length === 0 || projects.length === 0}
            onClick={() => setSeed({ kind: "new" })}
          >
            <PlusIcon />
            <T>New routine</T>
          </Button>
        </div>
      }
    >
      {routines.error ? <p className="text-destructive text-sm">{routines.error}</p> : null}
      {routines.routines.length === 0 && !routines.loading ? (
        <div className="grid gap-3">
          <p className="text-muted-foreground text-sm">
            <T>
              A routine runs an agent on a schedule, like a morning briefing or a weekly security
              check. Start from one of these or make your own.
            </T>
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3">
            {starters.map((starter) => {
              const agent = agents.find((candidate) => candidate.name === starter.agentName);
              return (
                <button
                  key={starter.name}
                  type="button"
                  disabled={agents.length === 0 || projects.length === 0}
                  onClick={() => setSeed({ kind: "new", ...starter })}
                  className="flex cursor-pointer flex-col gap-2 rounded-xl border border-dashed bg-card/40 p-4 text-left transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-60"
                >
                  <span className="flex items-center gap-2 font-medium text-sm">
                    {agent ? (
                      <AgentFace agent={agent} size={20} />
                    ) : (
                      <RepeatIcon className="size-4" />
                    )}
                    {starter.name}
                  </span>
                  <span className="line-clamp-2 text-muted-foreground text-xs">
                    {starter.prompt}
                  </span>
                  <span className="text-muted-foreground text-xs">{starter.when}</span>
                </button>
              );
            })}
          </div>
          {agents.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              <T>Add your crew on the Agents page first.</T>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
          {routines.routines.map((task) => (
            <RoutineCard
              key={task.id}
              task={task}
              agents={agents}
              projects={projects}
              timeZone={routines.timeZone}
              onEdit={() => setSeed({ kind: "edit", task })}
              onToggle={(enabled) => void routines.setEnabled(task, enabled)}
              onRun={() => void routines.runNow(task)}
              onDelete={async () => {
                const message = gt('Delete "{name}"? Tasks it already ran stay.', {
                  name: routineName(task),
                });
                const confirmed =
                  (await requestConfirmDialog(message, { variant: "destructive" })) ??
                  window.confirm(message);
                if (confirmed) await routines.remove(task);
              }}
            />
          ))}
        </div>
      )}
      {seed ? (
        <RoutineDialog
          seed={seed}
          agents={agents}
          projects={projects}
          onSave={routines.save}
          onClose={() => setSeed(null)}
        />
      ) : null}
    </VznPage>
  );
}

function useRoutineStarters() {
  const gt = useGT();
  return [
    {
      name: gt("Morning briefing"),
      agentName: "batman",
      prompt: gt(
        "Look at what changed in this project since yesterday: commits, open pull requests and failing checks. Write a short briefing with anything that needs me.",
      ),
      when: gt("Weekdays at 9:00"),
      schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
    },
    {
      name: gt("Security sweep"),
      agentName: "kratos",
      prompt: gt(
        "Review this week's changes and the dependencies for security issues. List each finding with its risk and a fix. Do not change files.",
      ),
      when: gt("Mondays at 10:00"),
      schedule: { type: "fixed_time", timeOfDay: "10:00", weekdays: [1] },
    },
    {
      name: gt("Weekly changelog"),
      agentName: "saul",
      prompt: gt(
        "Write release notes for everything merged this week, in plain language, grouped by feature.",
      ),
      when: gt("Fridays at 16:00"),
      schedule: { type: "fixed_time", timeOfDay: "16:00", weekdays: [5] },
    },
  ] as const;
}

function RoutineCard({
  task,
  agents,
  projects,
  timeZone,
  onEdit,
  onToggle,
  onRun,
  onDelete,
}: {
  readonly task: ScheduledTask;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly timeZone: string | undefined;
  readonly onEdit: () => void;
  readonly onToggle: (enabled: boolean) => void;
  readonly onRun: () => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const now = new Date(useNowMinute());
  const { timestampFormat } = usePrimarySettings();
  const agent = routineAgent(task, agents);
  const project = projects.find((candidate) => candidate.id === task.projectId);
  const status =
    task.lastRunStatus === "running"
      ? { label: gt("Running"), tone: "text-amber-400" }
      : task.lastRunStatus === "failed"
        ? { label: gt("Last run failed"), tone: "text-red-400" }
        : task.lastRunStatus === "succeeded"
          ? { label: gt("Last run started"), tone: "text-muted-foreground" }
          : { label: gt("Not run yet"), tone: "text-muted-foreground" };

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card p-4 transition-opacity",
        !task.enabled && "opacity-60",
      )}
    >
      <div className="flex items-start gap-3">
        {agent ? (
          <AgentFace
            agent={agent}
            size={28}
            state={task.lastRunStatus === "running" ? "working" : "idle"}
          />
        ) : (
          <span className="grid size-7 place-items-center rounded-full bg-muted">
            <RepeatIcon className="size-3.5 text-muted-foreground" />
          </span>
        )}
        <button type="button" onClick={onEdit} className="min-w-0 flex-1 cursor-pointer text-left">
          <span className="block truncate font-medium text-sm">{routineName(task)}</span>
          <span className="block truncate text-muted-foreground text-xs">
            {agent?.label ?? gt("No agent")}
            {project ? ` · ${project.title}` : ""}
          </span>
        </button>
        <Switch
          checked={task.enabled}
          onCheckedChange={onToggle}
          aria-label={gt("Turn {name} on or off", { name: routineName(task) })}
        />
      </div>
      <p className="line-clamp-2 text-muted-foreground text-xs">{task.prompt}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
          <RepeatIcon className="size-3" />
          {task.schedule.type === "interval" && intervalHours(task.schedule.everyMs) !== null
            ? gt("Every {hours} h", { hours: intervalHours(task.schedule.everyMs) ?? 0 })
            : scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt)}
        </span>
        {task.enabled && task.nextRunAt ? (
          <span className="text-muted-foreground">
            {gt("Next {time}", { time: whenLabel(new Date(task.nextRunAt), now, locale) })}
          </span>
        ) : null}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <span className={cn("text-xs", status.tone)}>
          {status.label}
          {task.runCount > 0 ? (
            <span className="text-muted-foreground">
              {" · "}
              {gt("{count} runs", { count: task.runCount })}
            </span>
          ) : null}
        </span>
        <div className="flex items-center gap-1">
          <Button size="xs" variant="ghost" onClick={onRun}>
            <PlayIcon />
            <T>Run now</T>
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("More for {name}", { name: routineName(task) })}
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <PencilIcon />
                <T>Edit</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onDelete}>
                <Trash2Icon />
                <T>Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
    </div>
  );
}

const CADENCES: ReadonlyArray<RoutineCadence> = ["daily", "weekdays", "weekly", "hourly", "once"];

export function RoutineDialog({
  seed,
  agents,
  projects,
  onSave,
  onClose,
}: {
  readonly seed: RoutineSeed;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onSave: (input: ScheduledTaskUpsertInput) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const existing = seed.kind === "edit" ? seed.task : null;
  const [name, setName] = useState(() =>
    existing ? routineName(existing) : seed.kind === "new" ? (seed.name ?? "") : "",
  );
  const [prompt, setPrompt] = useState(() =>
    existing ? existing.prompt : seed.kind === "new" ? (seed.prompt ?? "") : "",
  );
  const [agentName, setAgentName] = useState<string | undefined>(() =>
    existing
      ? routineAgent(existing, agents)?.name
      : seed.kind === "new"
        ? seed.agentName
        : undefined,
  );
  const [schedule, setSchedule] = useState<RoutineScheduleDraft>(() =>
    routineDraftFromSchedule(
      existing?.schedule ?? (seed.kind === "new" ? (seed.schedule ?? null) : null),
    ),
  );
  const [project, setProject] = useState<EnvironmentProject | undefined>(() =>
    existing ? projects.find((candidate) => candidate.id === existing.projectId) : undefined,
  );
  const [saving, setSaving] = useState(false);
  const agent = agents.find((candidate) => candidate.name === agentName) ?? agents[0];
  const target = project ?? projects[0];
  const branches = usePaginatedBranches({
    environmentId: target?.repositoryIdentity ? target.environmentId : null,
    cwd: target?.repositoryIdentity ? target.workspaceRoot : null,
    query: "",
  });
  const parsed = scheduleFromRoutineDraft(schedule);
  const canSave =
    name.trim().length > 0 &&
    prompt.trim().length > 0 &&
    agent !== undefined &&
    target !== undefined &&
    parsed !== null;
  const set = (patch: Partial<RoutineScheduleDraft>) =>
    setSchedule((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    const ok = await onSave({
      ...(existing ? { id: existing.id, requireExisting: true } : {}),
      title: routineTitle(agent, name),
      prompt: prompt.trim(),
      enabled: existing?.enabled ?? true,
      schedule: parsed,
      projectId: target.id as ProjectId,
      threadMode: "new_thread",
      // A repository gets a fresh branch per run, so a run never trips over the last one.
      workspaceStrategy: target.repositoryIdentity
        ? { type: "worktree", baseRef: scheduledTaskWorktreeBaseRef("", branches.refs) }
        : { type: "root" },
      modelSelection: { instanceId: CLAUDE_INSTANCE, model: agentModel(agent) },
      runtimeMode: agentRuntimeMode(agent),
      interactionMode: DEFAULT_INTERACTION_MODE,
      creationSource: "web",
    });
    setSaving(false);
    if (ok) onClose();
  };

  const cadenceLabel: Record<RoutineCadence, string> = {
    daily: gt("Daily"),
    weekdays: gt("Weekdays"),
    weekly: gt("Weekly"),
    hourly: gt("Every few hours"),
    once: gt("Once"),
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? gt("Edit routine") : gt("New routine")}</DialogTitle>
          <DialogDescription>
            <T>
              Each run starts a new task for the agent, on its own branch when the project is a
              repository.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="grid min-w-0 gap-4">
            <Input
              aria-label={gt("Name")}
              placeholder={gt("Morning briefing")}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
            <VoiceTextarea
              ownerKey="routine-prompt"
              aria-label={gt("What it does")}
              placeholder={gt("Summarize yesterday's commits and anything that needs me")}
              value={prompt}
              onValueChange={setPrompt}
            />
            <div className="grid gap-2">
              <span className="font-medium text-muted-foreground text-xs">
                <T>Agent</T>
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
                    <AgentFace agent={candidate} size={20} />
                    <span className="truncate font-medium">{candidate.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-2">
              <span className="font-medium text-muted-foreground text-xs">
                <T>Repeat</T>
              </span>
              <ToggleGroup
                aria-label={gt("Repeat")}
                variant="segmented"
                value={[schedule.cadence]}
                onValueChange={(next) => {
                  if (next[0]) set({ cadence: next[0] as RoutineCadence });
                }}
              >
                {CADENCES.map((cadence) => (
                  <Toggle key={cadence} value={cadence}>
                    {cadenceLabel[cadence]}
                  </Toggle>
                ))}
              </ToggleGroup>
              {schedule.cadence === "weekly" ? (
                <div className="flex flex-wrap gap-1">
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                    const on = schedule.weekdays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          set({
                            weekdays: on
                              ? schedule.weekdays.filter((value) => value !== day)
                              : [...schedule.weekdays, day],
                          })
                        }
                        className={cn(
                          "h-7 min-w-10 cursor-pointer rounded-md border px-2 text-xs transition-colors hover:bg-accent",
                          on && "border-primary bg-accent font-medium",
                        )}
                      >
                        {weekdayShortLabel(day, locale)}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div className="flex items-center gap-2 text-sm">
                {schedule.cadence === "hourly" ? (
                  <>
                    <span className="text-muted-foreground">
                      <T>Every</T>
                    </span>
                    <Input
                      type="number"
                      min={1}
                      max={24}
                      className="w-20"
                      aria-label={gt("Hours")}
                      value={String(schedule.everyHours)}
                      onChange={(event) => set({ everyHours: Number(event.target.value) })}
                    />
                    <span className="text-muted-foreground">
                      <T>hours</T>
                    </span>
                  </>
                ) : schedule.cadence === "once" ? (
                  <Input
                    type="datetime-local"
                    className="w-auto"
                    aria-label={gt("Run at")}
                    value={schedule.runAt}
                    onChange={(event) => set({ runAt: event.target.value })}
                  />
                ) : (
                  <>
                    <span className="text-muted-foreground">
                      <T>At</T>
                    </span>
                    <Input
                      type="time"
                      className="w-32"
                      aria-label={gt("Time")}
                      value={schedule.time}
                      onChange={(event) => set({ time: event.target.value || "09:00" })}
                    />
                  </>
                )}
              </div>
              {parsed === null ? (
                <p className="text-destructive text-xs">
                  {schedule.cadence === "weekly"
                    ? gt("Pick at least one day.")
                    : schedule.cadence === "once"
                      ? gt("Pick a time in the future.")
                      : gt("Pick at least one hour.")}
                </p>
              ) : null}
            </div>
          </fieldset>
        </DialogPanel>
        <DialogFooter className="items-center sm:justify-between">
          <ProjectSelect projects={projects} value={target} onChange={setProject} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button disabled={!canSave || saving} onClick={() => void save()}>
              {existing ? gt("Save") : gt("Create routine")}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
