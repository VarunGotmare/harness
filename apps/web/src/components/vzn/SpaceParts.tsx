import {
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadFamilies } from "../../state/threads";
import { spaceThreadState, type Space, type SpaceThreadState } from "./spaces";

/** The thread on screen, if the route shows one. */
export function useRouteThread() {
  const params = useParams({ strict: false }) as {
    readonly environmentId?: string;
    readonly threadId?: string;
  };
  return params.environmentId && params.threadId
    ? { environmentId: params.environmentId, threadId: params.threadId }
    : null;
}

/** The Space a thread belongs to: as its orchestrator, or as one of its threads. */
export function spaceOfThread(
  spaces: ReadonlyArray<Space>,
  ref: { readonly environmentId: string; readonly threadId: string } | null,
) {
  if (ref === null) return undefined;
  return spaces.find(
    (space) =>
      space.orchestrator.environmentId === ref.environmentId &&
      (space.orchestrator.id === ref.threadId ||
        space.threads.some((thread) => thread.id === ref.threadId)),
  );
}

const DOT_TONE: Record<SpaceThreadState, string> = {
  "needs-you": "bg-warning",
  working: "border-2 border-info border-t-transparent bg-transparent",
  idle: "border border-muted-foreground/60 bg-transparent",
  done: "bg-success",
};

export function SpaceStateDot({
  state,
  className,
}: {
  readonly state: SpaceThreadState;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT_TONE[state], className)}
    />
  );
}

export function useSpaceStateLabels(): Record<SpaceThreadState, string> {
  const gt = useGT();
  return {
    "needs-you": gt("Needs you"),
    working: gt("Working"),
    idle: gt("Idle"),
    done: gt("Done"),
  };
}

/** One line on what a thread is doing, under its title. */
export function useSpaceThreadStatus() {
  const gt = useGT();
  return (thread: EnvironmentThreadShell) => {
    if (thread.hasPendingApprovals) return gt("Waiting for your approval");
    if (thread.hasPendingUserInput) return gt("Asked you a question");
    if (thread.runtime?.status === "queued") return gt("Queued");
    if (thread.runtime?.lastError) return gt("Stopped with an error");
    const pr = thread.pullRequests.at(-1);
    if (pr) return gt("PR #{number} linked", { number: pr.number });
    const state = spaceThreadState(thread);
    if (state === "working") return gt("Working…");
    if (state === "done") return gt("Marked done");
    return gt("Ready for your next message");
  };
}

/**
 * The shell leaves out settled delegated threads, so a Space keeps its orchestrator's thread
 * family loaded while it is listed; otherwise finished threads would drop off its board.
 */
export function useSpaceFamilies(spaces: ReadonlyArray<Space>) {
  const keys = spaces
    .map((space) =>
      scopedThreadKey(scopeThreadRef(space.orchestrator.environmentId, space.orchestrator.id)),
    )
    .toSorted()
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds each Space's thread family in the family registry while the sidebar lists it
  useEffect(() => {
    if (keys === "") return;
    const releases = keys.split("\n").flatMap((key) => {
      const ref = parseScopedThreadKey(key);
      return ref === null
        ? []
        : [threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId)];
    });
    return () => {
      for (const release of releases) release();
    };
  }, [keys]);
}
