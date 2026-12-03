import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts";
import { leadBlocksToMarkdown } from "@t3tools/shared/leadBlocks";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { isCoordinatorThread } from "./agents";

/**
 * What a thread sent another with `t3_thread_send`, folded to one quiet row. A report back to the
 * thread's lead reads "Sent to coordinator"; the text stays hidden until the row is opened.
 */
export function VznSentToThreadRow(props: {
  readonly recipientThreadId: ThreadId;
  readonly text: string;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const [open, setOpen] = useState(false);
  const current = useQuietThreadShell(ctx.threadRef);
  const recipient = useQuietThreadShell(
    scopeThreadRef(ctx.activeThreadEnvironmentId, props.recipientThreadId),
  );
  const toLead =
    current?.lineage.parentThreadId === props.recipientThreadId ||
    current?.lineage.rootThreadId === props.recipientThreadId ||
    (recipient !== null && isCoordinatorThread(recipient));
  const label = toLead
    ? gt("Sent to coordinator")
    : gt("Sent to {title}", { title: recipient?.title.trim() || gt("another thread") });
  // Find reads the DOM, so the text stays mounted but hidden while find is open.
  const mounted = open || ctx.findActive;
  return (
    <div className="min-w-0 px-1 py-0.5" data-sent-to-thread={props.recipientThreadId}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 text-muted-foreground text-sm hover:text-foreground"
        aria-expanded={open}
      >
        <span>{label}</span>
        <ChevronRightIcon
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
          aria-hidden
        />
      </button>
      {mounted ? (
        <div
          hidden={!open}
          className="mt-1.5 rounded-lg border border-border/60 bg-card/40 px-3 py-2 text-sm"
        >
          {/* The thread is what lets its images, file tiles and links resolve, as in any reply. */}
          <ChatMarkdown
            text={leadBlocksToMarkdown(props.text)}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            lineBreaks
            skills={ctx.skills}
            onUseArtifactTemplate={ctx.onUseArtifactTemplate}
            onRunShellCommand={ctx.onRunShellCommand}
            onImageExpand={ctx.onImageExpand}
          />
        </div>
      ) : null}
    </div>
  );
}
