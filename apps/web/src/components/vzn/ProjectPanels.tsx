import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  SearchIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { useRightPanelStore } from "../../rightPanelStore";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { hasUnseenCompletion } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { AgentFace } from "./AgentFace";
import { agentForThread, taskState, taskTitle } from "./agents";
import {
  spaceOfThread,
  useSpaceEntries,
  useSpaceProjectKeys,
  useSpaceThreadStatus,
} from "./SpaceParts";
import {
  listSpaces,
  SPACE_DONE_TAG,
  SPACE_STATE_ORDER,
  spaceThreadState,
  type Space,
  type SpaceThreadState,
} from "./spaces";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { useTaskLive } from "./useTaskLive";
import { ProjectContext } from "./ProjectContext";

export { ProjectContext };

const IDLE_PREVIEW = 6;

const STATE_ICON: Record<SpaceThreadState, { icon: LucideIcon; tone: string }> = {
  "needs-you": { icon: CircleAlertIcon, tone: "text-warning" },
  // The loader ring must turn, as Spinner does; the row adds the visibility observer.
  working: { icon: LoaderCircleIcon, tone: "text-info motion-safe:visible-animate-spin" },
  idle: { icon: CircleDashedIcon, tone: "text-muted-foreground" },
  done: { icon: CircleCheckIcon, tone: "text-success" },
};

function PullRequestChip({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const pr = thread.pullRequests.at(-1);
  if (!pr) return null;
  const snapshot = pr.snapshot;
  const { Icon, toneClassName } =
    PULL_REQUEST_STATE_PRESENTATION[
      snapshot === null ? "open" : snapshot.isDraft ? "draft" : snapshot.state
    ];
  return (
    <span className="flex items-center gap-2 text-muted-foreground text-xs">
      <span className="inline-flex items-center gap-1">
        <Icon className={cn("size-3.5", toneClassName)} />
        <span className="text-foreground tabular-nums">#{pr.number}</span>
      </span>
      {snapshot?.additions !== undefined && snapshot.deletions !== undefined ? (
        <span className="tabular-nums">
          <span className="text-success">+{snapshot.additions}</span>{" "}
          <span className="text-destructive">−{snapshot.deletions}</span>
        </span>
      ) : null}
    </span>
  );
}

function ThreadRow({
  thread,
  status,
  active,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly status: string;
  readonly active: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { agents } = useAgentWorkspace();
  const { timestampFormat } = usePrimarySettings();
  const setTag = useOrchestrationCommand(threadEnvironment.setTag);
  const agent = agentForThread(thread, agents);
  const state = spaceThreadState(thread);
  const { icon: StateIcon, tone } = STATE_ICON[state];
  const unread = state !== "working" && hasUnseenCompletion(thread);
  // The same plain-words line as the Agents rail; only a running row subscribes to its thread.
  const live = useTaskLive(thread, taskState(thread) === "running");
  return (
    <li className="group/row relative">
      <button
        type="button"
        data-active={active}
        className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-start hover:bg-muted/50 data-[active=true]:bg-muted"
        onClick={onOpen}
      >
        <StateIcon
          ref={state === "working" ? observeVisibleAnimation : undefined}
          className={cn("mt-0.5 size-4 shrink-0", tone)}
          aria-label={state}
        />
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm">{taskTitle(thread)}</span>
            {agent ? <AgentFace agent={agent} size={14} /> : null}
          </span>
          <span
            className={cn(
              "line-clamp-2 text-xs [overflow-wrap:anywhere]",
              state === "needs-you" ? "text-warning-foreground" : "text-muted-foreground",
            )}
          >
            {live?.detail ?? status}
          </span>
          <PullRequestChip thread={thread} />
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5 text-muted-foreground text-xs group-hover/row:invisible">
          {formatShortTimestamp(thread.updatedAt, timestampFormat)}
          {unread ? (
            <span aria-label={gt("New")} className="size-1.5 rounded-full bg-info" />
          ) : null}
        </span>
      </button>
      {state === "idle" || state === "done" ? (
        <span className="invisible absolute top-1.5 right-1.5 group-hover/row:visible">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={state === "done" ? gt("Reopen") : gt("Mark done")}
            onClick={() =>
              void setTag({
                environmentId: thread.environmentId,
                input: { threadId: thread.id, tag: SPACE_DONE_TAG, tagged: state !== "done" },
              })
            }
          >
            {state === "done" ? <RotateCcwIcon /> : <CheckIcon />}
          </Button>
        </span>
      ) : null}
    </li>
  );
}

function BoardSection({
  title,
  count,
  defaultOpen,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly defaultOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="grid gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1 justify-self-start rounded-md px-2.5 py-1 text-muted-foreground text-sm hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        {title} · <span className="tabular-nums">{count}</span>
        <ChevronDownIcon className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
      </button>
      {open ? children : null}
    </section>
  );
}

/** A Space's threads by what they need: you first, then working, idle and done. */
export function SpaceThreadBoard({
  threads,
  activeThreadId,
  onOpen,
}: {
  readonly threads: Space["threads"];
  readonly activeThreadId?: string | undefined;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const statusOf = useSpaceThreadStatus();
  const [query, setQuery] = useState("");
  const [allIdle, setAllIdle] = useState(false);
  const labels: Record<SpaceThreadState, string> = {
    "needs-you": gt("Waiting on you"),
    working: gt("Working"),
    idle: gt("Idle"),
    done: gt("Done"),
  };
  const search = query.trim().toLowerCase();
  const rows = threads.map((thread) => ({ thread, status: statusOf(thread) }));
  const shown =
    search === ""
      ? rows
      : rows.filter(({ thread, status }) =>
          `${taskTitle(thread)} ${status}`.toLowerCase().includes(search),
        );
  return (
    <div className="grid gap-3">
      <label className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          value={query}
          aria-label={gt("Search threads")}
          placeholder={gt("Search threads")}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
        />
      </label>
      {threads.length === 0 ? (
        <p className="px-3 py-6 text-center text-muted-foreground text-sm">
          <T>
            Ask the orchestrator something and it opens a thread for each part. They show up here,
            not in your chats.
          </T>
        </p>
      ) : shown.length === 0 ? (
        <p className="px-3 py-2 text-muted-foreground text-sm">
          <T>No threads match.</T>
        </p>
      ) : (
        SPACE_STATE_ORDER.map((state) => {
          const group = shown
            .filter(({ thread }) => spaceThreadState(thread) === state)
            .toSorted((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
          if (group.length === 0) return null;
          const capped =
            state === "idle" && !allIdle && search === "" ? group.slice(0, IDLE_PREVIEW) : group;
          return (
            <BoardSection
              key={state}
              title={labels[state]}
              count={group.length}
              defaultOpen={state !== "done" || search !== ""}
            >
              <ul className="grid gap-0.5">
                {capped.map(({ thread, status }) => (
                  <ThreadRow
                    key={thread.id}
                    thread={thread}
                    status={status}
                    active={thread.id === activeThreadId}
                    onOpen={() => onOpen(thread)}
                  />
                ))}
              </ul>
              {capped.length < group.length ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="justify-self-center"
                  onClick={() => setAllIdle(true)}
                >
                  <T>Show more</T>
                </Button>
              ) : null}
            </BoardSection>
          );
        })
      )}
    </div>
  );
}

/**
 * A Space thread opened beside its orchestrator: back to the Threads list, its title, and done.
 * Renders nothing for a thread outside a Space, so other side threads keep their own chrome.
 */
export function SpaceThreadPaneHeader({
  parentRef,
  thread,
  onBack,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const setTag = useOrchestrationCommand(threadEnvironment.setTag);
  if (thread === null) return null;
  const space = spaceOfThread(listSpaces(allThreads, spaceProjects), parentRef);
  if (!space || !space.threads.some((candidate) => candidate.id === thread.id)) return null;
  const done = spaceThreadState(thread) === "done";
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b px-1.5">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt("Back to threads")}
        onClick={onBack}
      >
        <ChevronLeftIcon />
      </Button>
      <h2 className="min-w-0 flex-1 truncate text-sm">{taskTitle(thread)}</h2>
      <Button
        size="icon-xs"
        variant={done ? "ghost" : "ghost-muted"}
        aria-label={done ? gt("Reopen") : gt("Mark done")}
        aria-pressed={done}
        onClick={() =>
          void setTag({
            environmentId: thread.environmentId,
            input: { threadId: thread.id, tag: SPACE_DONE_TAG, tagged: !done },
          })
        }
      >
        {done ? <CircleCheckIcon className="text-success" /> : <CircleCheckIcon />}
      </Button>
    </div>
  );
}

/** The Space's threads beside its orchestrator; one opens in the panel with its own composer. */
export function ProjectThreadsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const spaceProjects = useSpaceProjectKeys();
  const entries = useSpaceEntries();
  // A Space with no orchestrator yet still has the threads started in its project.
  const threads =
    spaceOfThread(listSpaces(allThreads, spaceProjects), threadRef)?.threads ??
    entries.find(
      (entry) =>
        entry.project.environmentId === threadRef.environmentId &&
        entry.threads.some((thread) => thread.id === threadRef.threadId),
    )?.threads;
  if (!threads) {
    return (
      <p className="px-3 py-6 text-center text-muted-foreground text-sm">
        <T>This chat is not part of a Space.</T>
      </p>
    );
  }
  return (
    <div className="h-full overflow-y-auto p-2">
      <SpaceThreadBoard
        threads={threads}
        activeThreadId={threadRef.threadId}
        onOpen={(thread) =>
          thread.id === threadRef.threadId
            ? undefined
            : useRightPanelStore.getState().openThread(threadRef, thread.id)
        }
      />
    </div>
  );
}

export function ProjectContextPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { allThreads } = useAgentWorkspace();
  const host = allThreads.find(
    (thread) =>
      thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
  );
  if (!host) return null;
  return (
    <div className="h-full overflow-y-auto p-3">
      <ProjectContext
        environmentId={host.environmentId}
        projectId={host.projectId}
        threadRef={threadRef}
      />
    </div>
  );
}
