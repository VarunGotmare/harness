import type { RecentArtifact } from "../../artifactViewerStore";
import type { ArtifactViewerItem } from "../../artifactViewerStore";

export interface SpaceOutput {
  readonly key: string;
  readonly item: ArtifactViewerItem;
  /** When it was made or last changed, in ms. */
  readonly at: number;
  readonly threadId: string;
}

/**
 * What a Space's threads made, newest first: its saved artifacts, the files and pages the chat
 * showed this session, and anything the reader pinned.
 */
export function mergeSpaceOutputs(input: {
  readonly artifacts: ReadonlyArray<SpaceOutput>;
  readonly recent: ReadonlyArray<RecentArtifact>;
  readonly pinned: ReadonlyArray<RecentArtifact>;
  readonly threadIds: ReadonlySet<string>;
}): ReadonlyArray<SpaceOutput> {
  const fromSession = (entry: RecentArtifact): SpaceOutput => ({
    key: entry.key,
    item: entry.item,
    at: Date.parse(entry.item.createdAt ?? "") || entry.seenAt,
    threadId: String(entry.item.threadRef.threadId),
  });
  const byKey = new Map<string, SpaceOutput>();
  for (const output of [
    ...input.artifacts,
    ...input.recent.map(fromSession),
    ...input.pinned.map(fromSession),
  ]) {
    if (!input.threadIds.has(output.threadId)) continue;
    const existing = byKey.get(output.key);
    if (existing === undefined || existing.at < output.at) byKey.set(output.key, output);
  }
  return [...byKey.values()].toSorted((left, right) => right.at - left.at);
}
