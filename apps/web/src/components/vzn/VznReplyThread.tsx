import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleIcon,
  CornerDownRightIcon,
  GlobeIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { use, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { agentForThread, isCoordinatorThread } from "./agents";
import { threadLane, type ThreadLane } from "./lanes";
import { inSameProject, isLongReply, linkHosts, reportsToLead } from "./replyThreads";
import { useVznAgents } from "./useAgentWorkspace";

/** Opens a thread the way the chat it is mentioned in does: a Space's Threads tab, or beside the chat. */
export function useOpenThread() {
  const ctx = use(TimelineRowCtx);
  const current = useQuietThreadShell(ctx.threadRef);
  return (threadId: ThreadId) => {
    if (ctx.threadRef && current !== null && isCoordinatorThread(current)) {
      useRightPanelStore.getState().openSpaceThread(ctx.threadRef, threadId);
      return;
    }
    ctx.onOpenThread(threadId, ctx.activeThreadEnvironmentId);
  };
}

/** The thread's live shell when it is in this chat's project, else null; see inSameProject. */
export function useProjectThread(threadId: ThreadId | undefined) {
  const ctx = use(TimelineRowCtx);
  const current = useQuietThreadShell(ctx.threadRef);
  const shell = useQuietThreadShell(
    threadId === undefined ? null : scopeThreadRef(ctx.activeThreadEnvironmentId, threadId),
  );
  return inSameProject(shell, current) ? shell : null;
}

/** The small "↳ thread" label above a lead reply about one thread; it opens that thread. */
export function VznReplyThreadChip(props: { readonly threadId: ThreadId }) {
  const gt = useGT();
  const shell = useProjectThread(props.threadId);
  const open = useOpenThread();
  if (shell === null) return null;
  const title = shell.title.trim() || gt("Thread");
  return (
    <button
      type="button"
      onClick={() => open(props.threadId)}
      className="mb-1 flex max-w-full items-center gap-1 text-muted-foreground text-xs hover:text-foreground"
      aria-label={gt("Open {title}", { title })}
      data-reply-thread={props.threadId}
    >
      <CornerDownRightIcon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{title}</span>
    </button>
  );
}

const LANE_ICON: Record<ThreadLane, typeof CircleIcon> = {
  working: LoaderCircleIcon,
  waiting: CircleAlertIcon,
  review: CircleIcon,
  finished: CheckCircle2Icon,
};

/**
 * Shown while the pointer is on a lead reply: the linked thread's live status and title, and the
 * sites the reply links to ("github.com +2"). Nothing renders when the reply has neither.
 */
export function VznReplyHoverPill(props: {
  readonly threadId: ThreadId | undefined;
  readonly text: string;
}) {
  const gt = useGT();
  const shell = useProjectThread(props.threadId);
  const open = useOpenThread();
  const hosts = linkHosts(props.text);
  if (shell === null && hosts.length === 0) return null;
  const lane = shell === null ? null : threadLane(shell);
  const Icon = lane === null ? CircleIcon : LANE_ICON[lane];
  const threadId = shell === null ? undefined : shell.id;
  const title = shell?.title.trim() || gt("Thread");
  return (
    <div
      className={cn(
        "pointer-events-none absolute -top-7 start-1 z-10 flex max-w-[calc(100%-0.5rem)] items-center gap-2 rounded-lg border border-border/70 bg-popover px-2 py-1 text-xs opacity-0 shadow-sm transition-opacity",
        "group-hover/assistant:pointer-events-auto group-hover/assistant:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100",
      )}
      data-reply-pill=""
    >
      {threadId !== undefined ? (
        <button
          type="button"
          onClick={() => open(threadId)}
          className="flex min-w-0 items-center gap-1.5 hover:underline"
          aria-label={gt("Open {title}", { title })}
        >
          <Icon
            className={cn(
              "size-3.5 shrink-0",
              lane === "working" && "animate-spin text-info",
              lane === "waiting" && "text-warning",
              lane === "finished" && "text-success",
              (lane === null || lane === "review") && "text-muted-foreground",
            )}
            aria-hidden
          />
          <span className="truncate font-medium">{title}</span>
        </button>
      ) : null}
      {hosts.length > 0 ? (
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <GlobeIcon className="size-3" aria-hidden />
          <span>{hosts[0]}</span>
          {hosts.length > 1 ? <span className="tabular-nums">+{hosts.length - 1}</span> : null}
        </span>
      ) : null}
    </div>
  );
}

/** The chat runs as a lead: a Space's main chat, or a top-level thread of the crew's lead agent. */
function useIsLeadThread(): boolean {
  const ctx = use(TimelineRowCtx);
  const current = useQuietThreadShell(ctx.threadRef);
  const { agents } = useVznAgents();
  if (current === null || current.lineage.parentThreadId !== null) return false;
  return isCoordinatorThread(current) || agentForThread(current, agents)?.lead === true;
}

/**
 * Keeps walls of text out of a lead's chat: a reply over about four lines or sixty words shows
 * its first two lines with "Show more", and "Open thread" when it is about one thread.
 */
export function VznLeadReplyGuard(props: {
  readonly text: string;
  readonly threadId: ThreadId | undefined;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const lead = useIsLeadThread();
  const open = useOpenThread();
  const [expanded, setExpanded] = useState(false);
  if (!lead || !isLongReply(props.text)) return props.children;
  // Find reads the DOM, so the whole reply shows while find is open.
  const folded = !expanded && !ctx.findActive;
  const threadId = props.threadId;
  return (
    <div data-lead-reply-guard={folded ? "folded" : "open"}>
      <div
        className={cn(
          folded &&
            "max-h-[2lh] overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]",
        )}
      >
        {props.children}
      </div>
      <div className="mt-1 flex items-center gap-3 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="text-muted-foreground hover:text-foreground"
          aria-expanded={!folded}
        >
          {folded ? gt("Show more") : gt("Show less")}
        </button>
        {folded && threadId !== undefined ? (
          <button
            type="button"
            onClick={() => open(threadId)}
            className="text-muted-foreground hover:text-foreground"
          >
            {gt("Open in thread")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The lead a delegated child reports to, or null: a `delegate_task` child or a task delegated
 * from a linked environment, never a provider-native subagent, side chat or workflow step.
 */
export function useReportsToLead(): ThreadId | null {
  const ctx = use(TimelineRowCtx);
  return reportsToLead(useQuietThreadShell(ctx.threadRef));
}
