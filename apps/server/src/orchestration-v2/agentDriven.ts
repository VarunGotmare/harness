import type { OrchestrationV2ServerCommand, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";

/** Commands that tell a chat's agent nothing: they sort, read, stop, or report back. */
const TELLS_NOTHING: ReadonlySet<OrchestrationV2ServerCommand["type"]> = new Set([
  "thread.archive",
  "thread.unarchive",
  "thread.delete",
  "thread.settle",
  "thread.auto-settle",
  "thread.unsettle",
  "thread.snooze",
  "thread.unsnooze",
  "thread.auto-settle.set",
  "thread.pin",
  "thread.unpin",
  "thread.pin.reorder",
  "thread.active.reorder",
  "thread.tag.set",
  "thread.visit",
  "thread.mark-unread",
  "thread.title.regeneration.complete",
  "thread.issue.link",
  "thread.issue.unlink",
  "thread.pull-request.link",
  "thread.pull-request.unlink",
  "thread.pull-request-link.sync",
  "thread.pull-request.sync",
  "thread.pull-request-watch.sync",
  "thread.background-work.settle",
  "thread.interrupt.unresponsive",
  "thread.stop",
  "message.reaction.set",
  "message.silent-reply.set",
  "run.interrupt",
  "run.output.submit",
  "subagent.stop",
  "notification.delivery.accept",
  "queued-run.cancel",
  "delegated_task.wake-policy",
  "delegated_task.completion-delivery.acknowledge",
  "delegated_task.completion-delivery.dispose",
  "delegated_task.remote.complete",
  "delegated_task.remote.stop",
  "thread.created.record",
  "secret_request.record",
  "feedback_request.record",
  "link_request.record",
] as const);

const tells = (command: OrchestrationV2ServerCommand): boolean => {
  if (TELLS_NOTHING.has(command.type)) return false;
  // VZN's own wake, such as a delegated child's result reaching the chat that asked for it.
  if (command.type === "message.dispatch") {
    return !(command.createdBy === "agent" && command.creationSource === "server");
  }
  if (command.type === "thread.metadata.update") {
    return (
      command.branch !== undefined ||
      command.worktreePath !== undefined ||
      command.continuation !== undefined
    );
  }
  return true;
};

/**
 * The tool call that steers `targetThreadId` with `command`, when that is another chat's agent or
 * a client outside VZN's chats. A tool call's scope reaches every command it dispatches, so no
 * tool has to remember to say so.
 */
export const steeringAgent = Effect.fnUntraced(function* (
  command: OrchestrationV2ServerCommand,
  targetThreadId: ThreadId,
) {
  const scope = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
  if (Option.isNone(scope) || !tells(command)) return undefined;
  const callerThreadId = scope.value.thread?.threadId ?? null;
  return callerThreadId === targetThreadId ? undefined : { callerThreadId };
});
