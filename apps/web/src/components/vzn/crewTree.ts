import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isProviderNativeSubagentThread } from "@t3tools/contracts";

import {
  agentForThread,
  crewHandoffFor,
  taskState,
  taskTitle,
  type TaskState,
  type VznAgent,
} from "./agents";
import {
  assignSidekickNames,
  sidekickLook,
  sidekickRoster,
  type SidekickLook,
  type SidekickName,
} from "./sidekicks/sidekicks";

/**
 * `task` is a crew agent's own task, `crew` work handed to another agent by `[Name]`, and
 * `sidekick` a subagent with no crew name, named from the nearest crew agent's roster.
 */
export type CrewNodeKind = "task" | "crew" | "sidekick";

export interface CrewTreeNode {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly kind: CrewNodeKind;
  readonly state: TaskState;
  /** A provider-native subagent (Claude's Agent tool): read-only, it can't take messages. */
  readonly native: boolean;
  /** The crew agent this node is (task and crew nodes), or that named it (sidekicks). */
  readonly agent: VznAgent | undefined;
  readonly sidekick: SidekickName | null;
  /** The face a sidekick wears; crew nodes draw their agent. */
  readonly look: SidekickLook | null;
  readonly name: string;
  readonly title: string;
  readonly depth: number;
  readonly children: ReadonlyArray<CrewTreeNode>;
}

export const crewThreadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

const parentKey = (thread: EnvironmentThreadShell) =>
  thread.lineage.parentThreadId === null
    ? null
    : `${thread.environmentId}:${thread.lineage.parentThreadId}`;

const isNative = (thread: EnvironmentThreadShell) =>
  isProviderNativeSubagentThread({
    lineage: thread.lineage,
    creationSource: thread.source.creationSource,
  });

const byCreated = (a: EnvironmentThreadShell, b: EnvironmentThreadShell) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting", "pending"]);

/** A native subagent as its parent's run reports it; its own child thread has no live run. */
export interface NativeSubagentStatus {
  readonly status: string;
  readonly completedAt: string | null;
}

/**
 * A node's state. A native subagent's child thread has no runtime of its own while its parent
 * runs it, so the parent's subagent record (or the shell's activity run) says if it still works.
 */
export function crewNodeState(
  thread: EnvironmentThreadShell,
  native?: NativeSubagentStatus,
): TaskState {
  const state = taskState(thread);
  const ended = state === "review" || state === "finished";
  if (!ended || !isNative(thread)) return state;
  if (native) {
    if (ACTIVE_RUN.has(native.status)) return "running";
    return native.status === "failed" ? "failed" : state;
  }
  const { activityRunStatus, status } = thread.source;
  const live =
    activityRunStatus !== undefined
      ? activityRunStatus !== null
      : status !== undefined && ACTIVE_RUN.has(status);
  return live ? "running" : state;
}

function endedAt(thread: EnvironmentThreadShell, native?: NativeSubagentStatus): string | null {
  const state = crewNodeState(thread, native);
  if (state !== "review" && state !== "finished" && state !== "failed") return null;
  return native?.completedAt ?? thread.latestRun?.completedAt ?? thread.updatedAt;
}

interface Draft {
  readonly thread: EnvironmentThreadShell;
  readonly kind: CrewNodeKind;
  readonly agent: VznAgent | undefined;
  readonly depth: number;
  /** When the node's work ended, never after its parent's: a helper is done when its task is. */
  readonly endedAt: string | null;
  readonly children: Draft[];
}

/**
 * Every crew task with the subagents under it, nested by `lineage.parentThreadId`, oldest
 * child first. `roots` picks the top threads by key; by default they are the crew's tasks whose
 * parent isn't in `threads`. Sidekick names are assigned per crew agent across the whole forest,
 * so two of Batman's helpers never share a name at the same time.
 */
export function buildCrewTree(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
  options: {
    readonly roots?: ReadonlyArray<string>;
    /** Native subagents' status from their parents' runs, by child thread key. */
    readonly native?: ReadonlyMap<string, NativeSubagentStatus>;
  } = {},
): ReadonlyArray<CrewTreeNode> {
  const live = threads.filter((thread) => thread.deletedAt === null);
  const byKey = new Map(live.map((thread) => [crewThreadKey(thread), thread]));
  const childrenOf = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of live) {
    const parent = parentKey(thread);
    if (parent === null || !byKey.has(parent)) continue;
    const list = childrenOf.get(parent) ?? [];
    list.push(thread);
    childrenOf.set(parent, list);
  }
  const rootThreads = options.roots
    ? options.roots.flatMap((key) => byKey.get(key) ?? [])
    : live.filter((thread) => {
        const parent = parentKey(thread);
        return (parent === null || !byKey.has(parent)) && agentForThread(thread, agents);
      });

  const visited = new Set<string>();
  const sidekicksByOwner = new Map<string, Draft[]>();
  const draft = (
    thread: EnvironmentThreadShell,
    depth: number,
    owner: VznAgent | undefined,
    parentEnd: string | null,
  ): Draft => {
    visited.add(crewThreadKey(thread));
    const titled = depth > 0 ? crewHandoffFor(thread.title, agents)?.agent : undefined;
    const kind: CrewNodeKind =
      depth === 0 ? "task" : titled && !isNative(thread) ? "crew" : "sidekick";
    const agent =
      kind === "task" ? agentForThread(thread, agents) : kind === "crew" ? titled : owner;
    const ownEnd = endedAt(thread, options.native?.get(crewThreadKey(thread)));
    const end =
      parentEnd === null ? ownEnd : ownEnd === null || parentEnd < ownEnd ? parentEnd : ownEnd;
    const node: Draft = { thread, kind, agent, depth, endedAt: end, children: [] };
    if (kind === "sidekick" && agent) {
      const list = sidekicksByOwner.get(agent.name) ?? [];
      list.push(node);
      sidekicksByOwner.set(agent.name, list);
    }
    const nextOwner = kind === "sidekick" ? owner : agent;
    for (const child of (childrenOf.get(crewThreadKey(thread)) ?? []).toSorted(byCreated)) {
      // A lineage cycle would recurse forever; each thread appears once.
      if (visited.has(crewThreadKey(child))) continue;
      node.children.push(draft(child, depth + 1, nextOwner, end));
    }
    return node;
  };
  const drafts = rootThreads
    .toSorted(byCreated)
    .flatMap((thread) =>
      visited.has(crewThreadKey(thread)) ? [] : [draft(thread, 0, undefined, null)],
    );

  const reserved = agents.map((agent) => agent.label);
  const names = new Map<string, SidekickName>();
  for (const [ownerName, list] of sidekicksByOwner) {
    const owner = agents.find((agent) => agent.name === ownerName)!;
    const assigned = assignSidekickNames(
      owner.label,
      sidekickRoster(owner),
      list.map((node) => ({
        key: crewThreadKey(node.thread),
        startedAt: node.thread.createdAt,
        endedAt: node.endedAt,
      })),
      reserved,
    );
    for (const [key, name] of assigned) names.set(key, name);
  }

  const finish = (node: Draft): CrewTreeNode => {
    const sidekick =
      node.kind === "sidekick" ? (names.get(crewThreadKey(node.thread)) ?? null) : null;
    const look =
      sidekick && node.agent ? sidekickLook(node.agent, sidekick.name, sidekick.entry) : null;
    return {
      key: crewThreadKey(node.thread),
      thread: node.thread,
      kind: node.kind,
      state: crewNodeState(node.thread, options.native?.get(crewThreadKey(node.thread))),
      native: isNative(node.thread),
      agent: node.agent,
      sidekick,
      look,
      name: sidekick?.name ?? node.agent?.label ?? taskTitle(node.thread),
      title: taskTitle(node.thread),
      depth: node.depth,
      children: node.children.map(finish),
    };
  };
  return drafts.map(finish);
}

/** The tree in reading order: each node, then its children. */
export function flattenCrewTree(nodes: ReadonlyArray<CrewTreeNode>): ReadonlyArray<CrewTreeNode> {
  return nodes.flatMap((node) => [node, ...flattenCrewTree(node.children)]);
}

/** Whether a node or anything under it is running or waiting on you. */
export function crewNodeIsLive(node: CrewTreeNode): boolean {
  const { state } = node;
  return (
    state === "running" ||
    state === "queued" ||
    state === "needs-you" ||
    node.children.some(crewNodeIsLive)
  );
}
