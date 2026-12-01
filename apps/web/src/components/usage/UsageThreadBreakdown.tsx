import type { EnvironmentId, UsageProviderKind } from "@t3tools/contracts";
import { formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { mergeThreadUsage } from "@t3tools/shared/usageMerge";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { UsersIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { useThreadShells } from "../../state/entities";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { AgentFace } from "../vzn/AgentFace";
import { useVznAgents } from "../vzn/useAgentWorkspace";
import {
  crewUsageRows,
  threadUsageRows,
  type CrewUsageRow,
  type ThreadUsageRow,
} from "./usageThreads";

const ROW_CLASS =
  "relative border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/50 has-focus-visible:bg-muted/50";

/** The usage breakdown by thread or by crew member, for the window and environments shown. */
export function UsageThreadBreakdown({
  view,
  metric,
  environments,
  hiddenProviders,
  figureClassName,
}: {
  readonly view: "thread" | "crew";
  readonly metric: "cost" | "tokens";
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly figureClassName: string;
}) {
  const navigate = useNavigate();
  const shells = useThreadShells();
  const { agents } = useVznAgents();
  const answered = environments.flatMap(({ environmentId, label, summary }) =>
    summary === null ? [] : [{ environmentId, label, summary }],
  );
  const totals = mergeThreadUsage(answered, (provider) => !hiddenProviders.has(provider));
  const threads = threadUsageRows(totals, shells, agents, metric);
  return (
    <UsageThreadTable
      view={view}
      metric={metric}
      threads={threads}
      crew={view === "crew" ? crewUsageRows(threads, metric) : []}
      environmentLabels={new Map(answered.map((entry) => [entry.environmentId, entry.label]))}
      serverTooOld={
        answered.length > 0 && answered.every((entry) => entry.summary.threads === undefined)
      }
      figureClassName={figureClassName}
      onOpenThread={(row) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: row.environmentId, threadId: row.threadId as never },
        })
      }
    />
  );
}

export function UsageThreadTable({
  view,
  metric,
  threads,
  crew,
  environmentLabels,
  serverTooOld,
  figureClassName,
  onOpenThread,
}: {
  readonly view: "thread" | "crew";
  readonly metric: "cost" | "tokens";
  readonly threads: readonly ThreadUsageRow[];
  readonly crew: readonly CrewUsageRow[];
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly serverTooOld: boolean;
  readonly figureClassName: string;
  readonly onOpenThread: (row: ThreadUsageRow) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const showEnvironment = new Set(threads.map((row) => row.environmentId)).size > 1;
  const value = (row: { readonly costUsd: number; readonly totalTokens: number }) =>
    metric === "tokens" ? row.totalTokens : row.costUsd;
  const rows = view === "crew" ? crew : threads;
  const peak = rows.reduce((max, row) => Math.max(max, value(row)), 0);
  const total = rows.reduce((sum, row) => sum + value(row), 0);

  const bar = (row: { readonly costUsd: number; readonly totalTokens: number }, color: string) =>
    value(row) > 0 && peak > 0 ? (
      <div aria-hidden className={cn("mt-1.5 h-0.5 max-w-48", figureClassName)}>
        <div
          className="h-full rounded-full"
          style={{ width: `max(0.5rem, ${(value(row) / peak) * 100}%)`, backgroundColor: color }}
        />
      </div>
    ) : null;
  const cost = (row: { readonly costUsd: number; readonly costUnknown: boolean }) =>
    row.costUnknown ? (
      <span className="text-muted-foreground">
        <T>Unpriced</T>
      </span>
    ) : (
      formatUsd(row.costUsd, locale)
    );
  const share = (row: { readonly costUsd: number; readonly totalTokens: number }) =>
    total > 0 ? formatPercent(value(row) / total) : "";

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-right text-xs text-muted-foreground">
          <th className="py-2 pr-3 pl-2 text-left font-normal">#</th>
          <th className="w-full py-2 text-left font-normal">
            {view === "crew" ? <T>Crew member</T> : <T>Thread</T>}
          </th>
          <th className="py-2 pl-6 font-normal">
            <T>Cost</T>
          </th>
          <th className="hidden py-2 pl-6 font-normal sm:table-cell">
            <T context="column heading, percentage share">Share</T>
          </th>
          <th className="py-2 pr-2 pl-6 font-normal">
            <T>Tokens</T>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={5} className="py-6 text-center text-muted-foreground">
              {serverTooOld ? (
                <T>Update this computer's server to see usage by thread.</T>
              ) : (
                <T>No thread activity in this window.</T>
              )}
            </td>
          </tr>
        ) : view === "crew" ? (
          crew.map((row, index) => (
            <tr key={row.name ?? "none"} className={ROW_CLASS}>
              <td className="py-2.5 pr-3 pl-2 text-left text-xs">{index + 1}</td>
              <td className="py-2.5 text-left whitespace-normal">
                <span className={cn("flex items-center gap-2 text-foreground", !peak && "py-1")}>
                  {row.agent ? (
                    <AgentFace agent={row.agent} size={18} />
                  ) : (
                    <UsersIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  )}
                  <span>{row.agent ? row.agent.label : gt("No crew member")}</span>
                  <span className="text-xs text-muted-foreground">
                    {row.threads === 1
                      ? gt("1 thread")
                      : gt("{count} threads", { count: row.threads })}
                  </span>
                </span>
                {bar(row, row.agent?.hex ?? "var(--muted-foreground)")}
              </td>
              <td className={cn("py-2.5 pl-6 text-foreground", figureClassName)}>{cost(row)}</td>
              <td className={cn("hidden py-2.5 pl-6 sm:table-cell", figureClassName)}>
                {share(row)}
              </td>
              <td className={cn("py-2.5 pr-2 pl-6", figureClassName)}>
                {formatTokens(row.totalTokens)}
              </td>
            </tr>
          ))
        ) : (
          threads.map((row, index) => (
            <tr key={row.key} className={ROW_CLASS}>
              <td className="py-2.5 pr-3 pl-2 text-left text-xs">{index + 1}</td>
              <td className="py-2.5 text-left whitespace-normal">
                <button
                  type="button"
                  disabled={row.title === null}
                  onClick={() => onOpenThread(row)}
                  className="flex min-w-0 items-center gap-2 text-left text-foreground outline-none after:absolute after:inset-0 disabled:text-muted-foreground"
                >
                  {row.agent ? <AgentFace agent={row.agent} size={18} /> : null}
                  <span className="min-w-0 truncate">{row.title ?? gt("Deleted thread")}</span>
                  {row.spaceMainChat ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <T>Space main chat</T>
                    </span>
                  ) : null}
                  {showEnvironment ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {environmentLabels.get(row.environmentId)}
                    </span>
                  ) : null}
                </button>
                {bar(row, row.agent?.hex ?? "var(--muted-foreground)")}
              </td>
              <td className={cn("py-2.5 pl-6 text-foreground", figureClassName)}>{cost(row)}</td>
              <td className={cn("hidden py-2.5 pl-6 sm:table-cell", figureClassName)}>
                {share(row)}
              </td>
              <td className={cn("py-2.5 pr-2 pl-6", figureClassName)}>
                {formatTokens(row.totalTokens)}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
