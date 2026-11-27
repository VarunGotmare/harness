import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskState, taskTitle, type VznAgent } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { VznPage } from "./VznParts";

type ActivityKind = "started" | "finished" | "failed" | "needs-you";

function activityEvents(threads: ReadonlyArray<EnvironmentThreadShell>, limit: number) {
  return threads
    .flatMap((thread) => {
      const list: Array<{ at: string; kind: ActivityKind }> = [
        { at: thread.createdAt, kind: "started" },
      ];
      const state = taskState(thread);
      const completedAt = thread.latestRun?.completedAt;
      if (state === "needs-you") list.push({ at: thread.updatedAt, kind: "needs-you" });
      else if (state === "failed") list.push({ at: thread.updatedAt, kind: "failed" });
      else if (state === "completed" && completedAt) {
        list.push({ at: completedAt, kind: "finished" });
      }
      return list.map((event) => ({ ...event, thread }));
    })
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

export function ActivityList({
  threads,
  agents,
  limit,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly limit: number;
}) {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const events = activityEvents(threads, limit);
  const verb = (kind: ActivityKind) =>
    ({
      started: gt("Started"),
      finished: gt("Finished"),
      failed: gt("Got stuck on"),
      "needs-you": gt("Needs you for"),
    })[kind];

  if (events.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>No activity yet.</T>
      </p>
    );
  }
  return (
    <ol className="grid">
      {events.map(({ at, kind, thread }) => {
        const agent = agentForThread(thread, agents);
        return (
          <li key={`${thread.environmentId}:${thread.id}:${kind}`}>
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
              className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-accent"
            >
              <span className="w-16 shrink-0 text-muted-foreground text-xs tabular-nums">
                {formatShortTimestamp(at, timestampFormat)}
              </span>
              {agent ? <AgentFace agent={agent} size={18} /> : null}
              <span className="w-16 shrink-0 truncate text-muted-foreground">{agent?.label}</span>
              <span className="min-w-0 flex-1 truncate">
                <T>
                  <Var>{verb(kind)}</Var> <Var>{taskTitle(thread)}</Var>
                </T>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

export function VznActivityPage() {
  const gt = useGT();
  const { agents, threads } = useAgentWorkspace();
  return (
    <VznPage title={gt("Activity")} subtitle={<T>Everything your agents did, newest first.</T>}>
      <ActivityList threads={threads} agents={agents} limit={200} />
    </VznPage>
  );
}
