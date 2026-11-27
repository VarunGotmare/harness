import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { agentForThread, taskState, taskTitle, type VznAgent } from "./agents";

/**
 * Approves the task's waiting request in one click. A question or anything the button cannot
 * answer opens the chat instead, where the full request is shown.
 */
export function ApproveButton({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const navigate = useNavigate();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const [busy, setBusy] = useState(false);
  const approval = pending?.approvals.find((request) => request.responseCapability === "live");
  if (!approval) {
    return (
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) })
        }
      >
        <T>Review</T>
      </Button>
    );
  }
  return (
    <Button
      size="xs"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await respond({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, requestId: approval.requestId, decision: "accept" },
        });
        setBusy(false);
      }}
    >
      <T>Approve</T>
    </Button>
  );
}

/** Toasts when an agent needs you or hands work to another agent, like the reference's corner cards. */
export function VznAgentToasts({
  agents,
  threads,
}: {
  readonly agents: ReadonlyArray<VznAgent>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const seen = useRef<Set<string> | null>(null);
  const events = threads.flatMap((thread) => {
    const agent = agentForThread(thread, agents);
    if (!agent) return [];
    const list: Array<{ key: string; title: string; thread: EnvironmentThreadShell }> = [];
    if (taskState(thread) === "needs-you") {
      list.push({
        key: `needs:${thread.id}:${thread.pendingUserInputAt ?? thread.updatedAt}`,
        title: gt("{name} needs your approval", { name: agent.label }),
        thread,
      });
    }
    const parentId = thread.lineage.parentThreadId;
    const parent = parentId ? threads.find((candidate) => candidate.id === parentId) : undefined;
    const from = parent ? agentForThread(parent, agents) : undefined;
    if (from && from.name !== agent.name) {
      list.push({
        key: `handoff:${thread.id}`,
        title: gt("{from} handed work to {to}", { from: from.label, to: agent.label }),
        thread,
      });
    }
    return list;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows a toast, an external system, once per new event
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(events.map((event) => event.key));
      return;
    }
    for (const event of events) {
      if (seen.current.has(event.key)) continue;
      seen.current.add(event.key);
      const ref = scopeThreadRef(event.thread.environmentId, event.thread.id);
      toastManager.add({
        type: "info",
        title: event.title,
        description: taskTitle(event.thread),
        actionProps: {
          children: gt("Open"),
          onClick: () =>
            void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
        },
      });
    }
  }, [events, gt, navigate]);
  return null;
}
