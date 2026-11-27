import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { makeWindow } from "@t3tools/shared/usageFormat";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { useState } from "react";

import { useProjects, useVisibleThreadShells } from "../../../state/entities";
import { primaryServerProvidersAtom } from "../../../state/server";
import { useUsage } from "../../../state/usage";
import { agentForThread, type VznAgent } from "../agents";
import { useAgentWorkspace } from "../useAgentWorkspace";

export interface VznUsageData {
  readonly totals: {
    readonly tokens: number;
    readonly costUsd: number;
    readonly sessions: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
  };
  readonly days: ReadonlyArray<{ day: string; tokens: number; costUsd: number }>;
  readonly models: ReadonlyArray<{ model: string; tokens: number; costUsd: number; share: number }>;
}

export interface VznLimitWindow {
  readonly label: string;
  readonly kind: "session" | "weekly" | "monthly" | "other";
  readonly usedPercent: number;
  readonly resetsAt: string | null;
  readonly windowMinutes: number | null;
}

export interface VznChat {
  readonly id: string;
  readonly environmentId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly project: string | null;
  readonly agent: string | null;
  readonly archived: boolean;
}

export interface VznData {
  readonly usage: VznUsageData | null;
  readonly usagePending: boolean;
  readonly limits: ReadonlyArray<VznLimitWindow>;
  readonly threads: ReadonlyArray<VznChat>;
  readonly projects: ReadonlyArray<{ id: string; name: string; chats: number }>;
  readonly agents: ReadonlyArray<{
    name: string;
    role: string;
    description: string;
    model: string | null;
    chats: number;
  }>;
  readonly agentList: ReadonlyArray<VznAgent>;
}

export function usageData(merged: MergedUsage): VznUsageData {
  return {
    totals: {
      tokens: merged.totalTokens,
      costUsd: merged.costUsd,
      sessions: merged.sessions,
      inputTokens: merged.uncachedInputTokens,
      outputTokens: merged.outputTokens + merged.reasoningTokens,
      cacheReadTokens: merged.cachedInputTokens,
      cacheWriteTokens: merged.cacheCreationTokens,
    },
    days: merged.daily.map((day) => ({
      day: day.day,
      tokens: day.totalTokens,
      costUsd: day.costUsd,
    })),
    models: merged.models
      .toSorted((a, b) => b.totalTokens - a.totalTokens)
      .map((model) => ({
        model: model.model,
        tokens: model.totalTokens,
        costUsd: model.costUsd,
        share: model.tokenShare,
      })),
  };
}

function chats(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
  projectNames: ReadonlyMap<string, string>,
): ReadonlyArray<VznChat> {
  return threads
    .map((thread) => ({
      id: thread.id,
      environmentId: thread.environmentId,
      title: thread.title,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      project: projectNames.get(thread.projectId) ?? null,
      agent: agentForThread(thread, agents)?.label ?? null,
      archived: thread.archivedAt !== null,
    }))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Everything VZN knows about the user's work, in the plain shapes mods and the home stats read. */
export function useVznData(): VznData {
  const [window] = useState(() => makeWindow(30));
  const { shown, isPending } = useUsage(window);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const threadShells = useVisibleThreadShells();
  const allProjects = useProjects();
  const { agents } = useAgentWorkspace();

  const projectNames = new Map(
    allProjects.map((project) => [project.id as string, project.title] as const),
  );
  const threads = chats(threadShells, agents, projectNames);
  const chatsByProject = new Map<string, number>();
  const chatsByAgent = new Map<string, number>();
  for (const thread of threadShells) {
    chatsByProject.set(thread.projectId, (chatsByProject.get(thread.projectId) ?? 0) + 1);
  }
  for (const thread of threads) {
    if (thread.agent) chatsByAgent.set(thread.agent, (chatsByAgent.get(thread.agent) ?? 0) + 1);
  }

  const limits: VznLimitWindow[] = [];
  for (const provider of providers) {
    for (const window of provider.usageLimits?.windows ?? []) {
      limits.push({
        label: window.label,
        kind: window.kind,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt ?? null,
        windowMinutes: window.windowDurationMins ?? null,
      });
    }
  }

  return {
    usage: shown ? usageData(shown.merged) : null,
    usagePending: isPending,
    limits,
    threads,
    projects: allProjects
      .filter((project) => project.archivedAt == null && !project.isScratch)
      .map((project) => ({
        id: project.id,
        name: project.title,
        chats: chatsByProject.get(project.id) ?? 0,
      })),
    agents: agents.map((agent) => ({
      name: agent.label,
      role: agent.role ?? "",
      description: agent.description,
      model: agent.model ?? null,
      chats: chatsByAgent.get(agent.label) ?? 0,
    })),
    agentList: agents,
  };
}
