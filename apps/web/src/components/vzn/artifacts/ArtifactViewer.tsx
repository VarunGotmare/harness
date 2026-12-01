import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, VznArtifact, VznArtifactType } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertTriangleIcon,
  BotIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Maximize2Icon,
  Minimize2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { lazy, type ReactNode, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { useComposerDraftStore } from "../../../composerDraftStore";
import { cn } from "../../../lib/utils";
import { useRightPanelStore } from "../../../rightPanelStore";
import { readLocalApi } from "../../../localApi";
import { vznArtifactsComplete } from "../../../state/claudeAgents";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { toastManager } from "../../ui/toast";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  allowArtifactToCallClaude,
  answerArtifactStorage,
  ARTIFACT_COMPLETE_LIMITS,
  ARTIFACT_SANDBOX,
  artifactExternalUrl,
  artifactFileName,
  artifactMayCallClaude,
  buildArtifactDocument,
  makeArtifactCompleteLimiter,
  makeArtifactLinkCooldown,
  parseArtifactMessage,
  type ArtifactRequest,
} from "./artifactDocument";
import { artifactReadAtom, useArtifactActions } from "./useArtifacts";
import { useArtifactTypeLabel } from "./ArtifactParts";

const ChatMarkdown = lazy(() => import("../../ChatMarkdown"));

// One for the whole app, so closing and reopening an artifact does not reset its count.
const artifactCompleteLimiter = makeArtifactCompleteLimiter();
// Also app-wide, so a page cannot bring the bar straight back after Cancel by reopening.
const artifactLinkCooldown = makeArtifactLinkCooldown();

const FENCE_LANGUAGE: Record<VznArtifactType, string> = {
  html: "html",
  markdown: "markdown",
  code: "",
  svg: "xml",
  mermaid: "mermaid",
  react: "tsx",
};

function fenced(content: string, language: string) {
  const longest = Math.max(2, ...Array.from(content.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}

/** What Preview shows for the types VZN draws itself, as markdown. */
function previewMarkdown(artifact: VznArtifact, content: string): string {
  switch (artifact.type) {
    case "markdown":
      return content;
    case "mermaid":
      return fenced(content, "mermaid");
    default:
      return fenced(content, artifact.language ?? FENCE_LANGUAGE[artifact.type]);
  }
}

function ArtifactFrame({
  artifactKey,
  artifact,
  content,
  environmentId,
  onError,
  overlay,
}: {
  readonly overlay?: ReactNode;
  readonly artifactKey: string;
  readonly artifact: VznArtifact;
  readonly content: string;
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const complete = useAtomCommand(vznArtifactsComplete, { reportFailure: false });
  const [asking, setAsking] = useState<((allowed: boolean) => void) | null>(null);
  const [opening, setOpening] = useState<{
    readonly url: string;
    readonly answer: (allowed: boolean) => void;
  } | null>(null);
  const openingRef = useRef(false);
  const srcDoc = buildArtifactDocument(artifact.type, content);

  const askToUseClaude = () =>
    artifactMayCallClaude(artifactKey)
      ? Promise.resolve(true)
      : new Promise<boolean>((resolve) => setAsking(() => resolve));

  const openLink = async (raw: unknown): Promise<boolean> => {
    const url = artifactExternalUrl(raw);
    if (url === null) throw new Error(gt("Artifacts can only open http and https links."));
    if (openingRef.current) throw new Error(gt("This page is already waiting to open a link."));
    if (artifactLinkCooldown.coolingDown(artifactKey)) {
      throw new Error(
        gt("You cancelled a link from this page. Wait a few seconds before it can ask again."),
      );
    }
    openingRef.current = true;
    const allowed = await new Promise<boolean>((answer) => setOpening({ url, answer })).finally(
      () => {
        openingRef.current = false;
      },
    );
    if (!allowed) {
      artifactLinkCooldown.cancelled(artifactKey);
      return false;
    }
    const api = readLocalApi();
    if (!api) throw new Error(gt("Link opening is unavailable."));
    await api.shell.openExternal(url);
    return true;
  };

  const run = async (request: ArtifactRequest): Promise<unknown> => {
    if (request.method === "openExternal") return openLink(request.params.url);
    if (request.method !== "complete") {
      return answerArtifactStorage(artifactKey, request.method, request.params);
    }
    if (!(await askToUseClaude()))
      throw new Error("The user didn't allow this page to use Claude.");
    const prompt = String(request.params.prompt ?? "");
    const call = artifactCompleteLimiter.begin(artifactKey, prompt);
    if (!call.ok) {
      const limits = ARTIFACT_COMPLETE_LIMITS;
      throw new Error(
        call.reason === "too-long"
          ? gt("This prompt is too long for window.claude.complete (over {count} characters).", {
              count: limits.maxPromptChars,
            })
          : call.reason === "busy"
            ? gt(
                "This page already has {count} window.claude.complete calls running. Wait for one to finish.",
                { count: limits.maxConcurrent },
              )
            : gt(
                "This page called window.claude.complete {count} times in the last minute, the most VZN allows. Try again in a minute.",
                { count: limits.maxPerMinute },
              ),
      );
    }
    const result = await complete({ environmentId, input: { prompt } }).finally(() => call.end());
    if (result._tag === "Success") return result.value.text;
    throw new Error(gt("Claude couldn't answer. Check that Claude is signed in on this computer."));
  };

  const onMessage = useEffectEvent((event: MessageEvent) => {
    const frame = frameRef.current;
    if (!frame || event.source !== frame.contentWindow) return;
    const message = parseArtifactMessage(event.data);
    if (!message) return;
    if (message.kind === "error") {
      onError(message.message);
      return;
    }
    const { request } = message;
    const reply = (body: { result?: unknown; error?: string }) =>
      frame.contentWindow?.postMessage({ vznArtifact: 1, id: request.id, ...body }, "*");
    run(request).then(
      (result) => reply({ result: result ?? null }),
      (error: unknown) => reply({ error: error instanceof Error ? error.message : String(error) }),
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sandboxed page talks to VZN only through window messages
  useEffect(() => {
    const listener = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  if (srcDoc === null) return null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {asking ? (
        <div className="flex items-center gap-2 border-b bg-card px-3 py-2 text-sm">
          <BotIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <T>This page wants to ask Claude. It runs on your Claude sign-in.</T>
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              asking(false);
              setAsking(null);
            }}
          >
            <T>Deny</T>
          </Button>
          <Button
            size="xs"
            onClick={() => {
              allowArtifactToCallClaude(artifactKey);
              asking(true);
              setAsking(null);
            }}
          >
            <T>Allow</T>
          </Button>
        </div>
      ) : null}
      {opening ? (
        <div className="flex items-center gap-2 border-b bg-card px-3 py-2 text-sm">
          <ExternalLinkIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <T>
              This page wants to open <Var>{opening.url}</Var> in your browser.
            </T>
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              opening.answer(false);
              setOpening(null);
            }}
          >
            <T>Cancel</T>
          </Button>
          <Button
            size="xs"
            onClick={() => {
              opening.answer(true);
              setOpening(null);
            }}
          >
            <T>Open</T>
          </Button>
        </div>
      ) : null}
      {/* The overlay covers the page only, so the bars above it never shift a pinned spot. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <iframe
          ref={frameRef}
          title={artifact.title}
          sandbox={ARTIFACT_SANDBOX}
          srcDoc={srcDoc}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
        {overlay}
      </div>
    </div>
  );
}

/** An artifact beside the chat: preview or code, every version, copy, download and edit. */
export function ArtifactViewer({
  threadRef,
  projectId,
  artifactId,
  initialVersion = null,
  frameOverlay,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: string;
  readonly artifactId: string;
  readonly initialVersion?: number | null;
  /** Drawn over the page's frame, such as the full-pane viewer's comment layer. */
  readonly frameOverlay?: ReactNode;
}) {
  const gt = useGT();
  const typeLabel = useArtifactTypeLabel();
  const [version, setVersion] = useState<number | null>(initialVersion);
  const [view, setView] = useState<"preview" | "code">("preview");
  const [draft, setDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const actions = useArtifactActions(threadRef.environmentId, projectId);
  const result = useAtomValue(
    artifactReadAtom(threadRef.environmentId, projectId, artifactId, version),
  );
  const data = AsyncResult.getOrElse(result, () => null);
  const maximized = useRightPanelStore(
    (state) => state.byThreadKey[scopedThreadKey(threadRef)]?.maximized === true,
  );

  const artifact = data?.artifact ?? null;
  if (artifact === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground text-sm">
        {data === null && result._tag !== "Failure" ? (
          <T>Loading…</T>
        ) : (
          <T>This artifact was deleted, or it is on a computer that isn't connected.</T>
        )}
      </div>
    );
  }
  const content = data?.content ?? null;
  const versions = artifact.versions;
  const shown = data?.version ?? versions.at(-1)?.version ?? 1;
  const index = versions.findIndex((entry) => entry.version === shown);
  const latest = index === versions.length - 1;
  const artifactKey = `${threadRef.environmentId}/${projectId}/${artifactId}`;
  const frameKey = `${artifactKey}@${shown}`;
  const drawsInFrame =
    artifact.type === "html" || artifact.type === "svg" || artifact.type === "react";
  const hasPreview = artifact.type !== "code";
  const showing = hasPreview ? view : "code";
  const pageError = error?.key === frameKey ? error.message : null;

  const step = (delta: number) => {
    const next = versions[index + delta];
    if (!next) return;
    setDraft(null);
    setVersion(index + delta === versions.length - 1 ? null : next.version);
  };

  const copy = async () => {
    if (content === null) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toastManager.add({ type: "error", title: gt("Couldn't copy") });
    }
  };

  const download = () => {
    if (content === null) return;
    const mime =
      artifact.type === "html"
        ? "text/html"
        : artifact.type === "svg"
          ? "image/svg+xml"
          : "text/plain";
    const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
    const link = document.createElement("a");
    link.href = url;
    link.download = artifactFileName(artifact.title, artifact.type, artifact.language);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const saveDraft = async () => {
    if (draft === null || draft === content) {
      setDraft(null);
      return;
    }
    const saved = await actions.save(artifactId, { content: draft, change: "edit" });
    if (saved !== null) {
      setDraft(null);
      setVersion(null);
    }
  };

  const restore = async () => {
    if (content === null) return;
    const saved = await actions.save(artifactId, { content, change: "restore" });
    if (saved !== null) {
      setVersion(null);
      toastManager.add({
        type: "success",
        title: gt("Restored version {n} as version {m}", { n: shown, m: saved }),
      });
    }
  };

  const tryFixing = () => {
    if (pageError === null) return;
    const prompt = `The "${artifact.title}" artifact (id ${artifact.id}, version ${shown}) shows this error. Please fix it with the artifact tool:\n\n${pageError}`;
    useComposerDraftStore.getState().setPrompt(threadRef, prompt);
    toastManager.add({
      type: "info",
      title: gt("Added the error to your message. Send it to fix."),
    });
  };

  const remove = async () => {
    if (!window.confirm(gt("Delete {title} and all its versions?", { title: artifact.title })))
      return;
    if (await actions.remove(artifactId)) {
      useRightPanelStore.getState().closeSurface(threadRef, `artifact:${projectId}/${artifactId}`);
    }
  };

  const versionEntry = versions[index];
  const versionNote =
    versionEntry === undefined
      ? ""
      : versionEntry.by === "user"
        ? versionEntry.change === "restore"
          ? gt("Restored by you")
          : gt("Edited by you")
        : versionEntry.change === "create"
          ? gt("Created")
          : gt("Updated");

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-artifact-viewer>
      <div className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
        <div className="grid min-w-0 flex-1">
          {renaming === null ? (
            <button
              type="button"
              className="truncate text-start font-medium text-sm"
              onDoubleClick={() => setRenaming(artifact.title)}
            >
              {artifact.title}
            </button>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const title = renaming.trim();
                setRenaming(null);
                if (title !== "" && title !== artifact.title)
                  void actions.save(artifactId, { title });
              }}
            >
              <input
                autoFocus
                aria-label={gt("Title")}
                className="w-full rounded-sm bg-input/40 px-1 font-medium text-sm outline-none"
                value={renaming}
                onChange={(event) => setRenaming(event.target.value)}
                onBlur={(event) => event.currentTarget.form?.requestSubmit()}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setRenaming(null);
                }}
              />
            </form>
          )}
          <span className="truncate text-muted-foreground text-xs">
            {typeLabel(artifact.type, artifact.language)} · {versionNote}
          </span>
        </div>
        {versions.length > 1 ? (
          <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground text-xs">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("Previous version")}
              disabled={index <= 0}
              onClick={() => step(-1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="tabular-nums" data-artifact-version>
              {gt("v{n} of {total}", { n: shown, total: versions.at(-1)?.version ?? shown })}
            </span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("Next version")}
              disabled={latest}
              onClick={() => step(1)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        ) : null}
        {hasPreview ? (
          <ToggleGroup
            aria-label={gt("View")}
            value={[showing]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "preview" || value === "code") setView(value);
            }}
          >
            <Toggle value="preview" size="sm">
              <T>Preview</T>
            </Toggle>
            <Toggle value="code" size="sm">
              <T>Code</T>
            </Toggle>
          </ToggleGroup>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={copied ? gt("Copied") : gt("Copy")}
          onClick={() => void copy()}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt("More")} />}
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={download}>
              <DownloadIcon />
              <T>Download</T>
            </MenuItem>
            <MenuItem
              onClick={() => {
                setView("code");
                setDraft(content ?? "");
              }}
            >
              <PencilIcon />
              <T>Edit</T>
            </MenuItem>
            <MenuItem onClick={() => setRenaming(artifact.title)}>
              <PencilIcon />
              <T>Rename</T>
            </MenuItem>
            <MenuItem
              onClick={() => useRightPanelStore.getState().setMaximized(threadRef, !maximized)}
            >
              {maximized ? <Minimize2Icon /> : <Maximize2Icon />}
              {maximized ? gt("Exit full screen") : gt("Full screen")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => void remove()}>
              <Trash2Icon />
              <T>Delete</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      {!latest && draft === null ? (
        <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-muted-foreground text-xs">
          <span className="min-w-0 flex-1">
            {gt("You're looking at version {n}. Older versions are read-only.", { n: shown })}
          </span>
          <Button size="micro" variant="ghost-muted" onClick={() => void restore()}>
            <RotateCcwIcon />
            <T>Restore</T>
          </Button>
          <Button size="micro" variant="ghost-muted" onClick={() => setVersion(null)}>
            <T>Latest</T>
          </Button>
        </div>
      ) : null}

      {pageError !== null && showing === "preview" ? (
        <div className="flex items-start gap-2 border-b border-destructive/30 bg-destructive/8 px-3 py-2 text-sm">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-medium">
              <T>This artifact hit an error</T>
            </span>
            <span className="line-clamp-2 font-mono text-muted-foreground text-xs [overflow-wrap:anywhere]">
              {pageError}
            </span>
          </div>
          <Button size="xs" variant="outline" onClick={tryFixing}>
            <WrenchIcon />
            <T>Try fixing</T>
          </Button>
        </div>
      ) : null}

      {content === null ? (
        <div className="flex flex-1 items-center justify-center p-8 text-muted-foreground text-sm">
          {result.waiting ? <T>Loading…</T> : <T>This version can't be shown. It is over 2 MB.</T>}
        </div>
      ) : draft !== null ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          <textarea
            autoFocus
            spellCheck={false}
            aria-label={gt("Artifact content")}
            className="min-h-0 flex-1 resize-none rounded-lg border bg-input/30 p-3 font-mono text-xs outline-none focus-visible:border-ring"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost-muted" onClick={() => setDraft(null)}>
              <T>Cancel</T>
            </Button>
            <Button size="sm" onClick={() => void saveDraft()}>
              <T>Save as new version</T>
            </Button>
          </div>
        </div>
      ) : showing === "preview" && drawsInFrame ? (
        <ArtifactFrame
          key={frameKey}
          artifactKey={artifactKey}
          artifact={artifact}
          content={content}
          environmentId={threadRef.environmentId}
          onError={(message) => setError({ key: frameKey, message })}
          overlay={frameOverlay}
        />
      ) : (
        <div
          className={cn(
            "min-h-0 flex-1 overflow-auto",
            artifact.type === "markdown" && showing === "preview" ? "px-6 py-5" : "p-3",
          )}
        >
          <Suspense fallback={null}>
            <ChatMarkdown
              text={
                showing === "preview"
                  ? previewMarkdown(artifact, content)
                  : fenced(content, artifact.language ?? FENCE_LANGUAGE[artifact.type])
              }
              cwd={undefined}
              environmentId={threadRef.environmentId}
              parseRawHtml={false}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
