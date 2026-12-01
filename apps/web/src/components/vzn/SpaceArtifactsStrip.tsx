import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId, type VznArtifact } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import {
  type ArtifactViewerItem,
  artifactViewerItemKey,
  artifactViewerItemName,
  useArtifactViewerStore,
} from "../../artifactViewerStore";
import { cn } from "../../lib/utils";
import { usePrimarySettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import { ArtifactThumbnail } from "../chat/ArtifactTile";
import { useProjectArtifacts } from "./artifacts/useArtifacts";
import { mergeSpaceOutputs, type SpaceOutput } from "./spaceOutputs";

export type { SpaceOutput };

const STRIP_PREVIEW = 1;
const NEW_FOR_MS = 24 * 60 * 60_000;

function artifactOutput(
  artifact: VznArtifact,
  environmentId: EnvironmentId,
  fallbackThreadId: string,
): SpaceOutput {
  const threadId = artifact.threadId ?? fallbackThreadId;
  const item: ArtifactViewerItem = {
    kind: "artifact",
    threadRef: scopeThreadRef(environmentId, ThreadId.make(threadId)),
    projectId: artifact.projectId,
    artifactId: artifact.id,
    title: artifact.title,
    type: artifact.type,
    ...(artifact.language === undefined ? {} : { language: artifact.language }),
    createdAt: artifact.updatedAt,
  };
  return {
    key: artifactViewerItemKey(item),
    item,
    at: Date.parse(artifact.updatedAt) || 0,
    threadId,
  };
}

export function useSpaceOutputs(
  environmentId: EnvironmentId,
  projectId: string | null,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  hostThreadId: string | null,
) {
  const { artifacts } = useProjectArtifacts(environmentId, projectId);
  const recent = useArtifactViewerStore((state) => state.recent);
  const pinned = useArtifactViewerStore((state) => state.pinned);
  const threadIds = new Set(threads.map((thread) => String(thread.id)));
  if (hostThreadId !== null) threadIds.add(hostThreadId);
  return mergeSpaceOutputs({
    artifacts: artifacts.map((artifact) =>
      artifactOutput(artifact, environmentId, hostThreadId ?? ""),
    ),
    recent,
    pinned,
    threadIds,
  });
}

/** The Threads home strip: recent outputs as thumbnails, newest first, with View all. */
export function SpaceArtifactsStrip(props: { readonly outputs: ReadonlyArray<SpaceOutput> }) {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const viewed = useArtifactViewerStore((state) => state.viewed);
  const pinned = useArtifactViewerStore((state) => state.pinned);
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  // Fixed when the strip mounts, so a badge does not flicker away under the reader.
  const [now] = useState(() => Date.now());
  if (props.outputs.length === 0) return null;
  const pinnedKeys = new Set(pinned.map((entry) => entry.key));
  const ordered = props.outputs.toSorted(
    (left, right) => Number(pinnedKeys.has(right.key)) - Number(pinnedKeys.has(left.key)),
  );
  const shown = all ? ordered : ordered.slice(0, STRIP_PREVIEW);
  return (
    <section className="grid gap-1.5" data-space-artifacts>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1 justify-self-start rounded-md px-2.5 py-1 text-muted-foreground text-sm hover:text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        <T>Artifacts</T>
        <ChevronDownIcon className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
      </button>
      {open ? (
        <div className={cn("grid grid-cols-2 gap-2 px-2.5")}>
          {shown.map((output) => {
            const fresh = !viewed.includes(output.key) && now - output.at < NEW_FOR_MS;
            return (
              <button
                key={output.key}
                type="button"
                className="group/strip relative grid gap-1 rounded-xl border border-border/70 bg-card p-1.5 text-start hover:bg-muted/40"
                aria-label={gt("Open {name}", { name: artifactViewerItemName(output.item) })}
                onClick={() => useArtifactViewerStore.getState().open(output.item)}
              >
                <ArtifactThumbnail item={output.item} width={128} height={64} />
                {fresh ? (
                  <span className="absolute start-2.5 top-2.5 rounded-xs bg-info px-1 py-px font-medium text-3xs text-white">
                    <T>New</T>
                  </span>
                ) : null}
                <span className="flex min-w-0 items-center gap-1 text-xs">
                  <span className="min-w-0 flex-1 truncate">
                    {artifactViewerItemName(output.item)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatShortTimestamp(new Date(output.at).toISOString(), timestampFormat)}
                  </span>
                </span>
              </button>
            );
          })}
          {ordered.length > STRIP_PREVIEW ? (
            <button
              type="button"
              className="flex min-h-24 items-center justify-center rounded-xl border border-border/70 border-dashed text-muted-foreground text-sm hover:bg-muted/40 hover:text-foreground"
              onClick={() => setAll((value) => !value)}
            >
              {all ? <T>Show fewer</T> : <T>View all</T>}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
