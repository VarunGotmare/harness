import type { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCircle2Icon, CircleIcon } from "lucide-react";
import { use } from "react";

import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import {
  STATUS_SECTIONS,
  statusRows,
  statusSummary,
  type StatusEntry,
  type StatusSection,
} from "./statusList";
import { inSameProject } from "./replyThreads";

/**
 * A compact, live list of a Space's threads: a count, one line, then Still working, Waiting for
 * you, Parked and Done. A row strikes through as its thread finishes, with no new message.
 */
export function VznLiveStatusCard(props: {
  readonly entries: ReadonlyArray<StatusEntry>;
  /** The lead's own line; without one the card writes it from the rows. */
  readonly summary?: string | null | undefined;
  /** The server listed these threads, as on a Space update, so each links even before it loads. */
  readonly trusted?: boolean;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const shells = useQuietThreadShells();
  const current = useQuietThreadShell(ctx.threadRef);
  const ids = new Set(props.entries.map((entry) => entry.threadId));
  const live = new Map(
    shells
      .filter(
        (shell) =>
          shell.environmentId === ctx.activeThreadEnvironmentId &&
          ids.has(shell.id) &&
          inSameProject(shell, current),
      )
      .map((shell) => [shell.id as string, shell] as const),
  );
  const rows = statusRows(props.entries, live, gt("Untitled thread"));
  const summary = statusSummary(rows);
  const heading: Record<StatusSection, string> = {
    working: gt("Still working"),
    waiting: gt("Waiting for you"),
    parked: gt("Parked"),
    done: gt("Done"),
  };
  const line =
    props.summary?.trim() ||
    (summary.kind === "needs-you"
      ? gt("{count, plural, one {One thread needs you.} other {{count} threads need you.}}", {
          count: summary.count,
        })
      : summary.kind === "moving"
        ? gt(
            "{count, plural, one {One thing is moving and nothing needs you right now.} other {{count} things are moving and nothing needs you right now.}}",
            { count: summary.count },
          )
        : gt("Nothing is running and nothing needs you right now."));
  const open = (threadId: ThreadId) => {
    if (ctx.threadRef) useRightPanelStore.getState().openSpaceThread(ctx.threadRef, threadId);
  };
  return (
    <div className="my-1 grid gap-2 px-1" data-live-status="">
      <p className="text-muted-foreground text-xs">
        {gt("{count, plural, one {{count} thread} other {{count} threads}}", {
          count: rows.length,
        })}
      </p>
      <p className="text-sm">{line}</p>
      {STATUS_SECTIONS.map((section) => {
        const sectionRows = rows.filter((row) => row.section === section);
        if (sectionRows.length === 0) return null;
        return (
          <section key={section} className="grid gap-1" data-live-status-section={section}>
            <h4 className="font-semibold text-sm">{heading[section]}</h4>
            <ul className="grid gap-1 ps-1">
              {sectionRows.map((row) => (
                <li
                  key={row.threadId}
                  className={cn(
                    "flex items-start gap-2 text-sm",
                    row.finished && "text-muted-foreground line-through",
                  )}
                  data-live-status-row={row.threadId}
                  data-finished={row.finished ? "" : undefined}
                >
                  {row.finished ? (
                    <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <CircleIcon
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  )}
                  <span className="min-w-0">
                    {row.linked || props.trusted === true ? (
                      <button
                        type="button"
                        onClick={() => open(row.threadId as ThreadId)}
                        className="underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-current"
                        aria-label={gt("Open {title}", { title: row.title })}
                      >
                        {row.title}
                      </button>
                    ) : (
                      <span>{row.title}</span>
                    )}
                    {row.note ? <span>: {row.note}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
