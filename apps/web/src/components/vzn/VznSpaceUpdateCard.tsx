import type { SpaceThreadUpdate, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use } from "react";

import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { formatShortTimestamp } from "../../timestampFormat";
import { TimelineRowCtx } from "../chat/timelineRowContext";

const ORDER: ReadonlyArray<SpaceThreadUpdate["state"]> = ["needs_you", "failed", "done", "working"];

const TONE: Record<SpaceThreadUpdate["state"], string> = {
  needs_you: "text-warning",
  failed: "text-destructive",
  done: "text-violet-500",
  working: "text-info",
};

/**
 * A Space orchestrator's update on its threads: what is ready for review, failed or needs the
 * user, and what is still going. A finished run stays open In review until the user resolves it. Each thread opens beside the chat, like on the Threads board.
 */
export function VznSpaceUpdateCard(props: {
  readonly threads: ReadonlyArray<SpaceThreadUpdate>;
  readonly createdAt: string;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const heading: Record<SpaceThreadUpdate["state"], string> = {
    needs_you: gt("Waiting for you"),
    failed: gt("Failed"),
    done: gt("In review"),
    working: gt("Still working"),
  };
  const open = (threadId: ThreadId) => {
    if (ctx.threadRef) useRightPanelStore.getState().openSpaceThread(ctx.threadRef, threadId);
  };
  return (
    <div
      className="my-1 grid gap-3 rounded-xl border border-border/70 bg-card/60 px-3.5 py-3"
      data-space-update
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-sm">
          <T>Thread updates</T>
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {formatShortTimestamp(props.createdAt, ctx.timestampFormat)}
        </span>
      </div>
      {ORDER.map((state) => {
        const rows = props.threads.filter((thread) => thread.state === state);
        if (rows.length === 0) return null;
        return (
          <section key={state} className="grid gap-0.5">
            <h4
              className={cn(
                "font-medium text-2xs uppercase tracking-wide",
                state === "working" ? "text-muted-foreground" : TONE[state],
              )}
            >
              {heading[state]} <span className="tabular-nums">{rows.length}</span>
            </h4>
            <ul className="grid gap-0.5">
              {rows.map((thread) => (
                <li key={thread.threadId}>
                  <button
                    type="button"
                    onClick={() => open(thread.threadId)}
                    className="group -mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent/60"
                    aria-label={gt("Open {title}", { title: thread.title })}
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full bg-current",
                        TONE[state],
                      )}
                    />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-sm">{thread.title}</span>
                      {thread.detail ? (
                        <span className="truncate text-muted-foreground text-xs">
                          {thread.detail}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRightIcon className="mt-1 size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
