import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "../../state/threads";
import { taskState } from "./agents";
import type { VznAgent } from "./agents";
import { buildCrewTree, type CrewTreeNode, type NativeSubagentStatus } from "./crewTree";

const EMPTY: ReadonlyMap<string, NativeSubagentStatus> = new Map();

/** One atom per set of parents, reading each parent's subagent records. */
const statusFamily = Atom.family((key: string) => {
  const parents = JSON.parse(key) as ReadonlyArray<readonly [EnvironmentId, ThreadId]>;
  let previous: { readonly text: string; readonly map: ReadonlyMap<string, NativeSubagentStatus> } =
    {
      text: "",
      map: EMPTY,
    };
  return Atom.make((get) => {
    const map = new Map<string, NativeSubagentStatus>();
    for (const [environmentId, threadId] of parents) {
      const detail = get(
        environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, threadId)),
      );
      for (const subagent of detail?.projection.subagents ?? []) {
        if (subagent.childThreadId === null) continue;
        map.set(`${environmentId}:${subagent.childThreadId}`, {
          status: subagent.status,
          completedAt: subagent.completedAt ? DateTime.formatIso(subagent.completedAt) : null,
        });
      }
    }
    const text = JSON.stringify([...map]);
    if (text === previous.text) return previous.map;
    previous = { text, map };
    return map;
  }).pipe(Atom.withLabel(`vzn-native-subagents:${key}`));
});

const NONE = Atom.make(EMPTY);

/**
 * Native subagents' status, read from the runs of the live threads that started them. Only
 * running parents are loaded, so a quiet crew loads nothing.
 */
function useNativeSubagentStatus(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, NativeSubagentStatus> {
  const byKey = new Map(threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]));
  const parents = new Set<string>();
  for (const thread of threads) {
    const parentId = thread.lineage.parentThreadId;
    if (parentId === null) continue;
    if (
      !isProviderNativeSubagentThread({
        lineage: thread.lineage,
        creationSource: thread.source.creationSource,
      })
    )
      continue;
    const parent = byKey.get(`${thread.environmentId}:${parentId}`);
    const state = parent ? taskState(parent) : null;
    if (state === "running" || state === "queued" || state === "needs-you") {
      parents.add(JSON.stringify([thread.environmentId, parentId]));
    }
  }
  const key = JSON.stringify([...parents].toSorted().map((entry) => JSON.parse(entry)));
  return useAtomValue(parents.size === 0 ? NONE : statusFamily(key));
}

/** The crew tree with native subagents' live status read from their parents' runs. */
export function useCrewTree(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<VznAgent>,
  roots?: ReadonlyArray<string>,
): ReadonlyArray<CrewTreeNode> {
  const native = useNativeSubagentStatus(threads);
  return buildCrewTree(threads, agents, { native, ...(roots ? { roots } : {}) });
}
