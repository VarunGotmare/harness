import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadUsageTotals } from "@t3tools/shared/usageMerge";

import { agentForThread, isCoordinatorThread, taskTitle, type VznAgent } from "../vzn/agents";

export interface ThreadUsageRow {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  /** Null when this client has no shell for the thread, such as one deleted after it ran. */
  readonly title: string | null;
  readonly agent: VznAgent | undefined;
  /** A Space's main chat, titled after the Space, rather than one of its threads. */
  readonly spaceMainChat: boolean;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly costUnknown: boolean;
}

export interface CrewUsageRow {
  /** The agent's name, or null for threads no crew member ran. */
  readonly name: string | null;
  readonly agent: VznAgent | undefined;
  readonly threads: number;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly costUnknown: boolean;
}

export function threadUsageRows(
  totals: readonly ThreadUsageTotals[],
  shells: readonly Pick<
    EnvironmentThreadShell,
    "environmentId" | "id" | "title" | "source" | "lineage"
  >[],
  agents: readonly VznAgent[],
  metric: "cost" | "tokens",
): readonly ThreadUsageRow[] {
  const shellByKey = new Map(shells.map((shell) => [`${shell.environmentId}:${shell.id}`, shell]));
  const rows = totals.map((entry) => {
    const key = `${entry.environmentId}:${entry.threadId}`;
    const shell = shellByKey.get(key);
    const agent = shell ? agentForThread(shell, agents) : undefined;
    return {
      key,
      environmentId: entry.environmentId,
      threadId: entry.threadId,
      // The crew member's face stands in for a delegated title's `[Name]` prefix.
      title: shell ? (agent ? taskTitle(shell) : shell.title) : null,
      agent,
      spaceMainChat: shell !== undefined && isCoordinatorThread(shell),
      costUsd: entry.costUsd,
      totalTokens: entry.totalTokens,
      costUnknown: entry.records > 0 && entry.unpricedRecords >= entry.records,
    };
  });
  return metric === "tokens" ? rows.toSorted((a, b) => b.totalTokens - a.totalTokens) : rows;
}

export function crewUsageRows(
  rows: readonly ThreadUsageRow[],
  metric: "cost" | "tokens",
): readonly CrewUsageRow[] {
  const byName = new Map<
    string | null,
    {
      name: string | null;
      agent: VznAgent | undefined;
      threads: number;
      costUsd: number;
      totalTokens: number;
      priced: boolean;
    }
  >();
  for (const row of rows) {
    const name = row.agent?.name ?? null;
    let entry = byName.get(name);
    if (entry === undefined) {
      entry = { name, agent: row.agent, threads: 0, costUsd: 0, totalTokens: 0, priced: false };
      byName.set(name, entry);
    }
    entry.threads += 1;
    entry.costUsd += row.costUsd;
    entry.totalTokens += row.totalTokens;
    if (!row.costUnknown) entry.priced = true;
  }
  return [...byName.values()]
    .map(({ priced, ...entry }) => ({ ...entry, costUnknown: !priced }))
    .toSorted((a, b) =>
      metric === "tokens"
        ? b.totalTokens - a.totalTokens
        : b.costUsd - a.costUsd || b.totalTokens - a.totalTokens,
    );
}
