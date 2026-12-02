import type { VznReportsListResult, ScopedThreadRef } from "@t3tools/contracts";

import {
  type ArtifactViewerItem,
  artifactViewerItemKey,
  type RecentArtifact,
} from "../../artifactViewerStore";

export interface SpaceOutput {
  readonly key: string;
  readonly item: ArtifactViewerItem;
  /** When it was made or last changed, in ms. */
  readonly at: number;
  readonly threadId: string;
  /** The key a pin saved before pages had a `root` is stored under. */
  readonly oldPinKey?: string | undefined;
}

/** A report file in the Space's folder at `root`, as an output opened beside `threadRef`. */
export function reportOutput(
  report: VznReportsListResult["reports"][number],
  threadRef: ScopedThreadRef,
  root: string,
): SpaceOutput {
  const item: ArtifactViewerItem = {
    kind: "page",
    threadRef,
    path: report.path,
    root,
    name: report.title,
    createdAt: report.updatedAt,
  };
  return {
    key: artifactViewerItemKey(item),
    item,
    at: Date.parse(report.updatedAt) || 0,
    threadId: String(threadRef.threadId),
  };
}

// One report file is one output, whichever thread it was opened or pinned from.
const identityOf = (output: SpaceOutput) => artifactViewerItemKey(output.item);

/**
 * What a Space's threads made, newest first: its saved artifacts, the report files in its folder,
 * the files and pages the chat showed this session, and anything the reader pinned. Pinned outputs
 * come first. The Threads strip and the Context list both render this exact list.
 */
export function mergeSpaceOutputs(input: {
  /** Already the project's own, so ones from archived or nested threads stay in. */
  readonly artifacts: ReadonlyArray<SpaceOutput>;
  readonly reports?: ReadonlyArray<SpaceOutput>;
  readonly recent: ReadonlyArray<RecentArtifact>;
  readonly pinned: ReadonlyArray<RecentArtifact>;
  readonly threadIds: ReadonlySet<string>;
  /** The Space's folder, and the threads that run in it rather than in a worktree. */
  readonly folder?: { readonly root: string; readonly threadIds: ReadonlySet<string> } | undefined;
}): ReadonlyArray<SpaceOutput> {
  const oldPinKeys = new Map<string, string>();
  const fromSession = (entry: RecentArtifact): SpaceOutput => {
    const threadId = String(entry.item.threadRef.threadId);
    let item = entry.item;
    if (
      item.kind === "page" &&
      item.root === undefined &&
      input.folder?.threadIds.has(threadId) === true
    ) {
      item = { ...item, path: item.path.replace(/^(?:\.\/)+/, ""), root: input.folder.root };
      oldPinKeys.set(artifactViewerItemKey(item), entry.key);
    }
    return {
      key: artifactViewerItemKey(item),
      item,
      at: Date.parse(item.createdAt ?? "") || entry.seenAt,
      threadId,
    };
  };
  const byKey = new Map<string, SpaceOutput>();
  const session = [...input.recent, ...input.pinned]
    .map(fromSession)
    .filter((output) => input.threadIds.has(output.threadId));
  for (const output of [...input.artifacts, ...(input.reports ?? []), ...session]) {
    const identity = identityOf(output);
    const existing = byKey.get(identity);
    if (existing === undefined || existing.at < output.at) {
      // The saved copy knows its title; the chat's own may not (an update carries only the id).
      const saved = existing?.item.kind === "artifact" ? existing : output;
      byKey.set(identity, { ...saved, at: output.at });
    }
  }
  const pinned = new Set(input.pinned.map((entry) => identityOf(fromSession(entry))));
  return [...byKey.values()]
    .map((output) => {
      const oldPinKey = oldPinKeys.get(identityOf(output));
      return oldPinKey === undefined ? output : { ...output, oldPinKey };
    })
    .toSorted(
      (left, right) =>
        Number(pinned.has(identityOf(right))) - Number(pinned.has(identityOf(left))) ||
        right.at - left.at,
    );
}
