import { RegistryContext } from "@effect/atom-react";
import type {
  EnvironmentId,
  ScopedThreadRef,
  VznArtifact,
  VznArtifactType,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  CodeIcon,
  FileTextIcon,
  GlobeIcon,
  ImageIcon,
  type LucideIcon,
  WorkflowIcon,
  AtomIcon,
} from "lucide-react";
import { useContext, useEffect, useState } from "react";

import { cn } from "../../../lib/utils";
import { ArtifactTile } from "../../chat/ArtifactTile";
import { useRightPanelStore } from "../../../rightPanelStore";
import { formatRelativeTimeLabel } from "../../../timestampFormat";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { useQuietThreadShell } from "../../../state/entities";
import { artifactReadAtom, artifactsListAtom, useProjectArtifacts } from "./useArtifacts";

const ICONS: Record<VznArtifactType, LucideIcon> = {
  html: GlobeIcon,
  markdown: FileTextIcon,
  code: CodeIcon,
  svg: ImageIcon,
  mermaid: WorkflowIcon,
  react: AtomIcon,
};

function ArtifactTypeIcon({
  type,
  className,
}: {
  readonly type: VznArtifactType;
  readonly className?: string;
}) {
  const Icon = ICONS[type];
  return <Icon className={className} />;
}

export function useArtifactTypeLabel() {
  const gt = useGT();
  return (type: VznArtifactType, language?: string) => {
    switch (type) {
      case "html":
        return gt("Page");
      case "markdown":
        return gt("Document");
      case "code":
        return language ? gt("Code · {language}", { language }) : gt("Code");
      case "svg":
        return gt("Image");
      case "mermaid":
        return gt("Diagram");
      case "react":
        return gt("Interactive");
    }
  };
}

const openArtifact = (
  threadRef: ScopedThreadRef,
  artifact: {
    readonly projectId: string;
    readonly id: string;
    readonly title?: string;
    readonly version?: number;
  },
) =>
  useRightPanelStore.getState().openArtifact(threadRef, {
    projectId: artifact.projectId,
    artifactId: artifact.id,
    ...(artifact.title ? { title: artifact.title } : {}),
    ...(artifact.version === undefined ? {} : { version: artifact.version }),
  });

/** An agent's `artifact` call in the chat: a card that opens the artifact beside the conversation. */
export function VznArtifactCard({
  threadRef,
  projectId,
  status,
  command,
  id,
  version,
  title,
  type,
  error,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: string | null;
  readonly status: "running" | "done" | "failed";
  readonly command: string;
  readonly id: string | null;
  readonly version: number | null;
  readonly title: string | null;
  readonly type: VznArtifactType | null;
  readonly error: string | null;
}) {
  const gt = useGT();
  const typeLabel = useArtifactTypeLabel();
  const registry = useContext(RegistryContext);
  const open = id !== null && projectId !== null && status === "done";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an agent just wrote a version on the host, so open viewers and lists re-read it
  useEffect(() => {
    if (!open || id === null || projectId === null) return;
    registry.refresh(artifactsListAtom(threadRef.environmentId, projectId));
    registry.refresh(artifactReadAtom(threadRef.environmentId, projectId, id, null));
  }, [open, id, projectId, registry, threadRef.environmentId]);

  const subtitle =
    status === "running"
      ? command === "create"
        ? gt("Creating…")
        : gt("Updating…")
      : status === "failed"
        ? (error ?? gt("Couldn't save the artifact"))
        : [
            type ? typeLabel(type) : null,
            version !== null && version > 1 ? gt("Version {n}", { n: version }) : null,
          ]
            .filter(Boolean)
            .join(" · ");

  if (open && id !== null && projectId !== null) {
    const artifactType = type ?? "html";
    return (
      <ArtifactTile
        item={{
          kind: "artifact",
          threadRef,
          projectId,
          artifactId: id,
          title: title ?? gt("Artifact"),
          type: artifactType,
        }}
        subtitle={subtitle}
      >
        <span className="flex size-full items-center justify-center bg-gradient-to-br from-muted/40 to-muted text-primary">
          <ArtifactTypeIcon type={artifactType} className="size-8 opacity-80" />
        </span>
      </ArtifactTile>
    );
  }

  // Still saving, or failed: a plain card until there is something to open.
  return (
    <div
      data-artifact-card
      className={cn(
        "my-1.5 flex w-full max-w-md items-center gap-3 overflow-hidden rounded-xl border bg-card px-3 py-2.5 text-start text-card-foreground",
        status === "failed" && "border-destructive/30",
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background text-primary">
        {status === "running" ? (
          <Spinner className="size-4" />
        ) : (
          <ArtifactTypeIcon type={type ?? "html"} className="size-4" />
        )}
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium text-sm">{title ?? gt("Artifact")}</span>
        <span
          className={cn(
            "truncate text-xs",
            status === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {subtitle}
        </span>
      </span>
    </div>
  );
}

/** A Space's (or chat project's) artifacts, newest first. `threadId` narrows it to one chat. */
export function SpaceArtifactsList({
  environmentId,
  projectId,
  threadRef,
  threadIds,
  limit,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string | null;
  /** Where an opened artifact goes: the panel beside this thread. */
  readonly threadRef: ScopedThreadRef;
  /** Show only artifacts these threads made. */
  readonly threadIds?: ReadonlySet<string>;
  readonly limit?: number;
}) {
  const gt = useGT();
  const { artifacts, loading } = useProjectArtifacts(environmentId, projectId);
  const [showAll, setShowAll] = useState(false);
  const shown = threadIds
    ? artifacts.filter((artifact) => artifact.threadId && threadIds.has(artifact.threadId))
    : artifacts;
  const visible = limit !== undefined && !showAll ? shown.slice(0, limit) : shown;

  if (loading && shown.length === 0) return null;
  if (shown.length === 0) {
    return (
      <p className="px-2 py-1 text-muted-foreground text-xs">
        <T>Pages, documents and diagrams agents make here show up in this list.</T>
      </p>
    );
  }
  return (
    <ul className="grid gap-0.5" data-artifacts-list>
      {visible.map((artifact: VznArtifact) => (
        <li key={artifact.id}>
          <button
            type="button"
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-start hover:bg-muted/50"
            onClick={() =>
              openArtifact(threadRef, {
                projectId: artifact.projectId,
                id: artifact.id,
                title: artifact.title,
              })
            }
          >
            <ArtifactTypeIcon
              type={artifact.type}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate text-sm">{artifact.title}</span>
            {artifact.versions.length > 1 ? (
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {gt("v{n}", { n: artifact.versions.at(-1)?.version ?? 1 })}
              </span>
            ) : null}
            <span className="shrink-0 text-muted-foreground text-xs">
              {formatRelativeTimeLabel(artifact.updatedAt)}
            </span>
          </button>
        </li>
      ))}
      {limit !== undefined && shown.length > limit ? (
        <li>
          <button
            type="button"
            className="px-2 py-1 text-muted-foreground text-xs hover:text-foreground"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? gt("Show fewer") : gt("Show all {count}", { count: shown.length })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** The Artifacts tab: everything agents made in the thread's project, or only in this chat. */
export function ArtifactsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const [scope, setScope] = useState<"chat" | "project">("project");
  const threadIds = new Set([String(threadRef.threadId)]);
  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3" data-artifacts-panel>
      <div className="flex items-center gap-2">
        <span className="flex-1 font-medium text-sm">
          <T>Artifacts</T>
        </span>
        <ToggleGroup
          aria-label={gt("Show")}
          value={[scope]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "chat" || value === "project") setScope(value);
          }}
        >
          <Toggle value="project" size="sm">
            <T>Project</T>
          </Toggle>
          <Toggle value="chat" size="sm">
            <T>This chat</T>
          </Toggle>
        </ToggleGroup>
      </div>
      <SpaceArtifactsList
        environmentId={threadRef.environmentId}
        projectId={shell?.projectId ?? null}
        threadRef={threadRef}
        {...(scope === "chat" ? { threadIds } : {})}
      />
    </div>
  );
}
