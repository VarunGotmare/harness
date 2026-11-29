import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskRouteParams, taskState, taskTitle, type VznAgent } from "./agents";
import { listHandoffs } from "./handoffs";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { handoffCountsLine, HandoffBoard } from "./VznHandoffBoard";
import { SectionTitle, VznPage } from "./VznParts";

type ActivityKind = "assigned" | "handed" | "started" | "finished" | "failed" | "needs-you";
type ActivityEvent = {
  readonly at: string;
  readonly kind: ActivityKind;
  readonly thread: EnvironmentThreadShell;
  /** Who the row is about: the agent, or you for work you assigned. */
  readonly who: VznAgent | "you" | undefined;
  readonly to?: VznAgent;
};

function activityEvents(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
  limit: number,
): ReadonlyArray<ActivityEvent> {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return threads
    .flatMap((thread) => {
      const agent = agentForThread(thread, agents);
      const parent = thread.lineage.parentThreadId
        ? byId.get(thread.lineage.parentThreadId)
        : undefined;
      const from = parent ? agentForThread(parent, agents) : undefined;
      const list: ActivityEvent[] = [];
      if (from && agent && from.name !== agent.name) {
        list.push({ at: thread.createdAt, kind: "handed", thread, who: from, to: agent });
      } else if (!parent && agent) {
        list.push({ at: thread.createdAt, kind: "assigned", thread, who: "you", to: agent });
      }
      list.push({
        at: thread.latestRun?.startedAt ?? thread.createdAt,
        kind: "started",
        thread,
        who: agent,
      });
      const state = taskState(thread);
      const completedAt = thread.latestRun?.completedAt;
      if (state === "needs-you")
        list.push({ at: thread.updatedAt, kind: "needs-you", thread, who: agent });
      else if (state === "failed")
        list.push({ at: thread.updatedAt, kind: "failed", thread, who: agent });
      else if (state === "completed" && completedAt) {
        list.push({ at: completedAt, kind: "finished", thread, who: agent });
      }
      return list;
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
  const events = activityEvents(threads, agents, limit);
  const describe = (event: ActivityEvent) => {
    const task = taskTitle(event.thread);
    const to = event.to?.label ?? "";
    switch (event.kind) {
      case "assigned":
        return gt("Assigned {task} to {to}", { task, to });
      case "handed":
        return gt("Handed {task} to {to}", { task, to });
      case "started":
        return gt("Started {task}", { task });
      case "finished":
        return gt("Finished {task}", { task });
      case "failed":
        return gt("Got stuck on {task}", { task });
      case "needs-you":
        return gt("Needs you for {task}", { task });
    }
  };

  if (events.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>No activity yet.</T>
      </p>
    );
  }
  return (
    <ol className="grid">
      {events.map((event) => (
        <li key={`${event.thread.environmentId}:${event.thread.id}:${event.kind}`}>
          <Link
            to="/task/$taskEnvironmentId/$taskId"
            params={taskRouteParams(event.thread)}
            className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-accent"
          >
            <span className="w-16 shrink-0 text-muted-foreground text-xs tabular-nums">
              {formatShortTimestamp(event.at, timestampFormat)}
            </span>
            <span className="flex w-20 shrink-0 items-center gap-1.5 truncate text-muted-foreground">
              {event.who === "you" ? (
                <T>You</T>
              ) : event.who ? (
                <>
                  <AgentFace agent={event.who} size={16} />
                  {event.who.label}
                </>
              ) : null}
            </span>
            <span className="min-w-0 flex-1 truncate">{describe(event)}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function VznActivityPage() {
  const gt = useGT();
  const { agents, threads, allThreads, sendToThread } = useAgentWorkspace();
  const handoffs = listHandoffs(threads, allThreads, agents);
  return (
    <VznPage
      title={gt("Activity")}
      subtitle={
        handoffs.length > 0 ? (
          handoffCountsLine(handoffs, gt)
        ) : (
          <T>Everything your agents did, newest first.</T>
        )
      }
      fullWidth
    >
      {handoffs.length > 0 ? (
        <section className="grid gap-2">
          <SectionTitle>
            <T>Handoffs</T>
          </SectionTitle>
          <HandoffBoard handoffs={handoffs} threads={threads} onSend={sendToThread} />
        </section>
      ) : null}
      <section className="grid max-w-3xl gap-2">
        <SectionTitle>
          <T>Feed</T>
        </SectionTitle>
        <ActivityList threads={threads} agents={agents} limit={200} />
      </section>
    </VznPage>
  );
}
