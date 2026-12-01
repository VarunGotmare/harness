import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import { taskRouteParams } from "./agents";
import { CrewNodeFace, CrewTree } from "./VznCrewTree";
import { useCrewTree } from "./useCrewTree";
import { crewNodeIsLive, flattenCrewTree, type CrewTreeNode } from "./crewTree";
import { listHandoffs } from "./handoffs";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { handoffCountsLine, HandoffBoard } from "./VznHandoffBoard";
import { SectionTitle, VznPage } from "./VznParts";

type ActivityKind =
  | "assigned"
  | "handed"
  | "started"
  | "review"
  | "finished"
  | "failed"
  | "needs-you";
type ActivityEvent = {
  readonly at: string;
  readonly kind: ActivityKind;
  readonly node: CrewTreeNode;
  /** Who the row is about: an agent or sidekick, or you for work you assigned. */
  readonly who: CrewTreeNode | "you";
  readonly to?: CrewTreeNode;
};

function activityEvents(
  nodes: ReadonlyArray<CrewTreeNode>,
  limit: number,
): ReadonlyArray<ActivityEvent> {
  const parents = new Map<string, CrewTreeNode>();
  for (const node of nodes) for (const child of node.children) parents.set(child.key, node);
  return nodes
    .flatMap((node) => {
      const { thread } = node;
      const parent = parents.get(node.key);
      const list: ActivityEvent[] = [];
      if (parent) {
        // A sidekick is handed its work by the agent whose roster named it.
        list.push({ at: thread.createdAt, kind: "handed", node, who: parent, to: node });
      } else if (node.agent) {
        list.push({ at: thread.createdAt, kind: "assigned", node, who: "you", to: node });
      }
      list.push({
        at: thread.latestRun?.startedAt ?? thread.createdAt,
        kind: "started",
        node,
        who: node,
      });
      const { state } = node;
      const completedAt = thread.latestRun?.completedAt;
      if (state === "needs-you")
        list.push({ at: thread.updatedAt, kind: "needs-you", node, who: node });
      else if (state === "failed")
        list.push({ at: thread.updatedAt, kind: "failed", node, who: node });
      else if (state === "review" && completedAt) {
        list.push({ at: completedAt, kind: "review", node, who: node });
      } else if (state === "finished") {
        if (completedAt) list.push({ at: completedAt, kind: "review", node, who: node });
        list.push({ at: thread.settledAt ?? thread.updatedAt, kind: "finished", node, who: node });
      }
      return list;
    })
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

/** The feed reads the crew tree, so native subagents and sidekicks show by their names. */
export function ActivityList({
  nodes,
  limit,
}: {
  /** Every node of the crew tree, flattened. */
  readonly nodes: ReadonlyArray<CrewTreeNode>;
  readonly limit: number;
}) {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const events = activityEvents(nodes, limit);
  const describe = (event: ActivityEvent) => {
    const task = event.node.title;
    const to = event.to?.name ?? "";
    switch (event.kind) {
      case "assigned":
        return gt("Assigned {task} to {to}", { task, to });
      case "handed":
        return gt("Handed {task} to {to}", { task, to });
      case "started":
        return gt("Started {task}", { task });
      case "review":
        return gt("{task} is ready for review", { task });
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
        <li key={`${event.node.key}:${event.kind}`}>
          <Link
            to="/task/$taskEnvironmentId/$taskId"
            params={taskRouteParams(event.node.thread)}
            className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-accent"
          >
            <span className="w-16 shrink-0 text-muted-foreground text-xs tabular-nums">
              {formatShortTimestamp(event.at, timestampFormat)}
            </span>
            <span className="flex w-24 shrink-0 items-center gap-1.5 truncate text-muted-foreground">
              {event.who === "you" ? (
                <T>You</T>
              ) : (
                <>
                  <CrewNodeFace node={event.who} size={16} />
                  <span className="truncate">{event.who.name}</span>
                </>
              )}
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
  const tree = useCrewTree(allThreads, agents);
  // Live work first; finished tasks with helpers stay a while so a run can be read back.
  const treeRoots = [
    ...tree.filter(crewNodeIsLive),
    ...tree
      .filter((node) => !crewNodeIsLive(node) && node.children.length > 0)
      .toSorted((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt))
      .slice(0, 5),
  ];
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
      {treeRoots.length > 0 ? (
        <section className="grid max-w-3xl gap-2" data-crew-tree>
          <SectionTitle>
            <T>Crew tree</T>
          </SectionTitle>
          <CrewTree nodes={treeRoots} onSend={sendToThread} />
        </section>
      ) : null}
      <section className="grid max-w-3xl gap-2">
        <SectionTitle>
          <T>Feed</T>
        </SectionTitle>
        <ActivityList nodes={flattenCrewTree(tree)} limit={200} />
      </section>
    </VznPage>
  );
}
