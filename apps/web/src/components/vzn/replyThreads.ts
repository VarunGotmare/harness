import { notificationChildThreadId } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ThreadId, type RunId } from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";

/**
 * Which thread each lead reply is about, so the main chat can show a small "↳ thread" chip above
 * it. A reply is about a thread when the message that woke its run came from that one thread (a
 * delegated result, a Space update on one thread, a message the thread sent), or when the run
 * relayed to exactly one thread with `t3_thread_send`. Only the first reply of each wake gets it.
 */

const DELEGATED_CHILD = /^Delegated task \S+(?: \(.*\))? in child thread (\S+)/gm;

function delegatedChild(text: string): ThreadId | null {
  const children = new Set([...text.matchAll(DELEGATED_CHILD)].map((match) => match[1] ?? ""));
  children.delete("");
  return children.size === 1 ? ThreadId.make([...children][0] ?? "") : null;
}

function wakeThread(entry: TimelineEntry): ThreadId | null | undefined {
  if (entry.kind === "message" && entry.message.role === "user") {
    const message = entry.message;
    if (message.createdBy !== "agent") return null;
    if (message.senderThreadId !== undefined) return message.senderThreadId;
    return message.text.startsWith("Delegated task ") ? delegatedChild(message.text) : null;
  }
  const item = entry.kind === "work" ? entry.entry.structuredPayload : undefined;
  if (item?.type !== "notification") return undefined;
  if (item.source.kind === "space_threads") {
    const reported = item.source.threads.filter((thread) => thread.state !== "working");
    return reported.length === 1 ? (reported[0]?.threadId ?? null) : null;
  }
  return notificationChildThreadId(item.source) ?? null;
}

export function replyThreadIds(
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyMap<string, ThreadId> {
  const result = new Map<string, ThreadId>();
  let wake: ThreadId | null = null;
  // A wake's thread goes on the first reply after it; later replies in the run stay bare.
  let wakePending = false;
  const sendsByRun = new Map<RunId, Set<ThreadId>>();
  const chippedRuns = new Set<RunId>();
  for (const entry of entries) {
    const woke = wakeThread(entry);
    if (woke !== undefined) {
      wake = woke;
      wakePending = woke !== null;
      continue;
    }
    if (entry.kind === "sent-message" && entry.recipientThreadId && entry.runId) {
      const sends = sendsByRun.get(entry.runId) ?? new Set();
      sends.add(entry.recipientThreadId);
      sendsByRun.set(entry.runId, sends);
      continue;
    }
    if (entry.kind !== "message" || entry.message.role !== "assistant") continue;
    const runId = entry.message.runId ?? null;
    if (wakePending && wake !== null) {
      result.set(entry.message.id, wake);
      wakePending = false;
      if (runId !== null) chippedRuns.add(runId);
      continue;
    }
    if (runId === null || chippedRuns.has(runId)) continue;
    const sends = sendsByRun.get(runId);
    if (sends?.size === 1) {
      const [only] = sends;
      if (only !== undefined) {
        result.set(entry.message.id, only);
        chippedRuns.add(runId);
      }
    }
  }
  return result;
}

const LINK = /\bhttps?:\/\/[^\s<>()[\]"'`]+/gi;

/** The sites a reply links to, in order, without `www.`, for the reply's hover pill. */
export function linkHosts(text: string): ReadonlyArray<string> {
  const hosts: string[] = [];
  for (const [url] of text.matchAll(LINK)) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      if (host !== "" && !hosts.includes(host)) hosts.push(host);
    } catch {
      // Not a URL after all; skip it.
    }
  }
  return hosts;
}

const LONG_REPLY_LINES = 4;
const LONG_REPLY_WORDS = 60;

/**
 * A lead reply long enough to fold to its first two lines: more than four lines or about sixty
 * words, outside code fences, so a short answer with a card stays whole.
 */
export function isLongReply(text: string): boolean {
  let inFence = false;
  let lines = 0;
  let words = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line === "") continue;
    lines += 1;
    words += line.split(/\s+/).length;
  }
  return lines > LONG_REPLY_LINES || words > LONG_REPLY_WORDS;
}

/**
 * A thread a lead's reply or card may link to: one this client knows in the same project as the
 * chat. Ids from anywhere else stay plain text, so a reply can't point at another project.
 */
export function inSameProject(
  shell: { readonly projectId: string } | null,
  current: { readonly projectId: string } | null,
): boolean {
  return shell !== null && current !== null && shell.projectId === current.projectId;
}

/**
 * The lead a delegated child reports to, or null: a `delegate_task` child or a task delegated
 * from a linked environment, never a provider-native subagent, side chat or workflow step.
 */
export function reportsToLead(
  shell:
    | (Pick<EnvironmentThreadShell, "lineage" | "delegatedFrom"> & {
        readonly source: { readonly creationSource?: string | undefined };
      })
    | null,
): ThreadId | null {
  if (shell === null) return null;
  const { lineage } = shell;
  if (lineage.parentThreadId === null || lineage.sideChat === true) return null;
  if (lineage.workflowStep === true) return null;
  const delegated =
    (lineage.relationshipToParent === "subagent" && shell.source.creationSource !== "provider") ||
    shell.delegatedFrom != null;
  return delegated ? lineage.parentThreadId : null;
}
