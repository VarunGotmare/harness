import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import * as Option from "effect/Option";
import { useEffect, useState } from "react";

import { useEnvironmentThread } from "../../state/threads";
import {
  holdDelay,
  liveFromProjection,
  withHeld,
  type HeldLive,
  type LiveVerb,
} from "./liveStatus";

export type { LiveVerb, TaskLive } from "./liveStatus";

/**
 * What a running task is doing, in plain words. Subscribes to the thread only while it runs, so
 * idle agents and rows cost nothing.
 */
export function useTaskLive(thread: EnvironmentThreadShell | undefined, running: boolean) {
  const gt = useGT();
  const state = useEnvironmentThread(
    running && thread ? thread.environmentId : null,
    running && thread ? thread.id : null,
  );
  const projection = Option.getOrNull(state.data);
  const next = running && projection ? liveFromProjection(projection, gt) : null;
  const [shown, setShown] = useState<HeldLive | null>(null);
  const verb = next?.verb ?? null;
  const detail = next?.detail ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a hold timer: a newer status replaces the one on screen only after that one has shown for LIVE_HOLD_MS, so fast tool calls do not flicker
  useEffect(() => {
    if (verb === null || detail === null) {
      if (shown === null) return;
      const timer = setTimeout(() => setShown(null), 0);
      return () => clearTimeout(timer);
    }
    // Read in the effect, not during render: the clock only decides when the timer fires.
    const now = new Date().getTime();
    const wait = holdDelay(shown, { verb, detail }, now);
    if (wait === null) return;
    const timer = setTimeout(() => setShown({ verb, detail, since: now + wait }), wait);
    return () => clearTimeout(timer);
  }, [verb, detail, shown]);
  return next === null ? null : withHeld(next, shown);
}

export function useLiveVerbLabel() {
  const gt = useGT();
  return (verb: LiveVerb) =>
    ({
      thinking: gt("Thinking"),
      researching: gt("Researching"),
      writing: gt("Writing"),
      running: gt("Running"),
      delegating: gt("Coordinating"),
      planning: gt("Planning"),
    })[verb];
}
