// oxlint-disable t3code/no-untranslated-copy -- agent prompts and starter files are model-facing text written to Claude Code
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ClaudeAgentDefinition, ClaudeAgentFile, RuntimeMode } from "@t3tools/contracts";

/** A Claude Code subagent from `~/.claude/agents`, with what VZN draws it as. */
export interface VznAgent extends ClaudeAgentFile {
  readonly label: string;
  readonly hex: string;
  readonly faceId: FaceId;
}

/** The colours Claude Code accepts in an agent's `color`, as VZN draws them. */
export const AGENT_COLORS = {
  yellow: "#f5c84c",
  orange: "#f0a33a",
  red: "#f2667f",
  pink: "#f27fd0",
  purple: "#a78bfa",
  blue: "#6aa6ff",
  cyan: "#5ad1e6",
  green: "#3ecf8e",
} as const;
export type AgentColor = keyof typeof AGENT_COLORS;

export const FACE_IDS = [
  "smile",
  "grin",
  "cool",
  "wink",
  "sleepy",
  "robot",
  "cat",
  "calm",
] as const;
export type FaceId = (typeof FACE_IDS)[number];

const agentLabel = (name: string) =>
  name
    .split("-")
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");

export function toVznAgent(file: ClaudeAgentFile): VznAgent {
  const hex = AGENT_COLORS[file.color as AgentColor] ?? "#9a9aa0";
  const faceId = (FACE_IDS as ReadonlyArray<string>).includes(file.face ?? "")
    ? (file.face as FaceId)
    : FACE_IDS[
        [...file.name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % FACE_IDS.length
      ]!;
  return { ...file, label: agentLabel(file.name), hex, faceId };
}

/** The lead first, then the rest by name. */
export function sortAgents(agents: ReadonlyArray<VznAgent>): ReadonlyArray<VznAgent> {
  return agents.toSorted((a, b) =>
    a.lead === b.lead ? a.name.localeCompare(b.name) : a.lead ? -1 : 1,
  );
}

export function leadAgent(agents: ReadonlyArray<VznAgent>): VznAgent | undefined {
  return agents.find((agent) => agent.lead);
}

export const agentTag = (agent: Pick<VznAgent, "name">) => `agent:${agent.name}`;

/** A thread belongs to an agent by its tag, or by the `[Name]` title prefix the lead gives work it delegates. */
export function agentForThread(
  thread: Pick<EnvironmentThreadShell, "title" | "source">,
  agents: ReadonlyArray<VznAgent>,
): VznAgent | undefined {
  const tags = thread.source.tags ?? [];
  const tagged = agents.find((agent) => tags.includes(agentTag(agent)));
  if (tagged) return tagged;
  const prefix = /^\s*\[([^\]]+)\]/.exec(thread.title)?.[1]?.trim().toLowerCase();
  if (!prefix) return undefined;
  return agents.find((agent) => agent.name === prefix || agent.label.toLowerCase() === prefix);
}

/** A delegated title starts with `[Agent]`; the task itself is the rest. */
export function taskTitle(thread: Pick<EnvironmentThreadShell, "title">): string {
  return thread.title.replace(/^\s*\[[^\]]+\]\s*/, "");
}

/**
 * The first message of an agent's task. A crew agent runs as the Claude Code subagent
 * of the same name. The lead runs in the main thread so it can start one thread per
 * crew member with `delegate_task`; subagents cannot start other agents.
 */
export function agentPrompt(agent: VznAgent, task: string, crew: ReadonlyArray<VznAgent>): string {
  if (!agent.lead) return `Use the ${agent.name} subagent for this task.\n\n${task}`;
  const roster = crew
    .filter((member) => member.name !== agent.name)
    .map((member) => `- ${member.name}: ${member.description}`)
    .join("\n");
  return [
    agent.prompt,
    roster.length > 0
      ? `Your crew (Claude Code subagents):\n${roster}\n\nFor work that suits a crew member, call delegate_task with a title that starts with their name in brackets, like "[${agentLabel(crew.find((member) => !member.lead)?.name ?? "scout")}] Research pricing pages", and a task that starts with "Use the <name> subagent for this task."`
      : "",
    `Task: ${task}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Claude Code's `model` field, as the model this thread starts with. */
export function agentModel(agent: Pick<VznAgent, "model">): string {
  const model = agent.model?.trim();
  if (!model || model === "inherit") return "claude-opus-5-5";
  if (model === "opus" || model === "sonnet" || model === "haiku") return `claude-${model}-5-5`;
  return model;
}

export const PERMISSION_MODES = ["default", "acceptEdits", "bypassPermissions"] as const;
export type PermissionModeId = (typeof PERMISSION_MODES)[number];

/** Claude Code's `permissionMode`, as the matching VZN runtime mode. */
export function agentRuntimeMode(agent: Pick<VznAgent, "permissionMode">): RuntimeMode {
  switch (agent.permissionMode) {
    case "default":
      return "approval-required";
    case "acceptEdits":
      return "auto-accept-edits";
    case "plan":
      return "approval-required";
    default:
      return "full-access";
  }
}

export type AgentState = "working" | "needs-you" | "blocked" | "idle";

export type TaskState = "running" | "needs-you" | "failed" | "completed" | "queued";

export function taskState(thread: EnvironmentThreadShell): TaskState {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return "needs-you";
  if (thread.runtime?.status === "queued") return "queued";
  if (threadRuntimeIsActive(thread.runtime)) return "running";
  if (thread.runtime?.lastError) return "failed";
  return "completed";
}

export function agentState(threads: ReadonlyArray<EnvironmentThreadShell>): AgentState {
  const states = threads.filter((thread) => thread.archivedAt === null).map(taskState);
  if (states.includes("needs-you")) return "needs-you";
  if (states.includes("running") || states.includes("queued")) return "working";
  const latest = threads[0];
  if (latest && taskState(latest) === "failed") return "blocked";
  return "idle";
}

/** Threads grouped by the agent that owns them, newest first; unowned threads are left out. */
export function threadsByAgent(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
): ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>> {
  const grouped = new Map<string, EnvironmentThreadShell[]>();
  const owners = new Map(threads.map((thread) => [thread.id, agentForThread(thread, agents)]));
  for (const thread of threads.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (thread.deletedAt !== null) continue;
    const agent = owners.get(thread.id);
    if (!agent) continue;
    // The native subagent run inside an agent's own task is part of that task, not another one.
    const parentId = thread.lineage.parentThreadId;
    if (parentId !== null && owners.get(parentId) === agent) continue;
    const list = grouped.get(agent.name) ?? [];
    list.push(thread);
    grouped.set(agent.name, list);
  }
  return grouped;
}

export const AGENT_STATE_TONE: Record<AgentState, string> = {
  working: "#f5c84c",
  "needs-you": "#f0a33a",
  blocked: "#f2667f",
  idle: "#6e6e73",
};

/** VZN's starter crew, written to `~/.claude/agents` only when the user adds it. */
export const STARTER_CREW: ReadonlyArray<ClaudeAgentDefinition> = [
  {
    name: "atlas",
    role: "Lead",
    color: "yellow",
    face: "smile",
    lead: true,
    model: "opus",
    description:
      "Lead agent. Plans a task and hands each part to the crew member best suited for it.",
    prompt:
      "You are Atlas, the lead agent. Read the task, make a short plan, then hand each part to the crew member best suited for it. Do small things yourself. Ask before anything irreversible, and finish with a short summary of what each agent did.",
  },
  {
    name: "scout",
    role: "Researcher",
    color: "blue",
    face: "grin",
    model: "sonnet",
    description:
      "Researches the web, docs and the codebase. Use for finding sources and facts before work starts.",
    prompt:
      "You are Scout, a researcher. Search the web, docs and the codebase. Cite every source, and finish with a short findings file.",
  },
  {
    name: "sage",
    role: "Analyst",
    color: "purple",
    face: "calm",
    model: "sonnet",
    description: "Reads documents and data and turns them into clear recommendations.",
    prompt:
      "You are Sage, an analyst. Read documents and data carefully, then give clear recommendations with the evidence behind each one.",
  },
  {
    name: "pixel",
    role: "Designer",
    color: "pink",
    face: "wink",
    model: "opus",
    description: "Designs UI, layouts and images that match the project's existing style.",
    prompt:
      "You are Pixel, a designer. Design UI, layouts and images that match the project's existing style. Show options before committing to one.",
  },
  {
    name: "quill",
    role: "Writer",
    color: "green",
    face: "cat",
    model: "sonnet",
    permissionMode: "acceptEdits",
    description: "Writes copy, docs and release notes in plain language.",
    prompt:
      "You are Quill, a writer. Write clear, plain copy and docs. Ask for approval before publishing anything.",
  },
  {
    name: "forge",
    role: "Builder",
    color: "orange",
    face: "robot",
    model: "opus",
    description: "Writes, tests and fixes code. Use for any change to the codebase.",
    prompt:
      "You are Forge, a builder. Write, test and fix code. Keep changes small and run the tests you touch.",
  },
  {
    name: "ward",
    role: "Security",
    color: "cyan",
    face: "cool",
    model: "opus",
    permissionMode: "default",
    tools: "Read, Grep, Glob, Bash",
    description: "Reviews changes for security issues. Use before shipping anything sensitive.",
    prompt:
      "You are Ward, a security reviewer. Review changes for security issues, and explain each finding with its risk and a fix. Do not change files.",
  },
];
