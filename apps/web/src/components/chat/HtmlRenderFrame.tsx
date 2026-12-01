import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { T, useGT, Var } from "gt-react";
import { useEffect, useState } from "react";

import { useAssetUrlRefresh } from "~/assets/assetUrls";
import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { toastManager } from "../ui/toast";
import {
  ArtifactTile,
  ARTIFACT_TILE_THUMBNAIL_HEIGHT,
  ARTIFACT_TILE_THUMBNAIL_WIDTH,
} from "./ArtifactTile";
import { HtmlRenderDialog } from "./HtmlRenderDialog";

const MIN_URL_LIFE_MS = 5 * 60_000;
const MAX_MEASURED_CONTENT_HEIGHTS = 200;
const TILE_SCALE = ARTIFACT_TILE_THUMBNAIL_WIDTH / HTML_RENDER_COLUMN_WIDTH;

// The height each render's page last reported, so a remounted tile reports it before its page loads.
const measuredContentHeights = new Map<string, number>();

function rememberContentHeight(attachmentId: string, height: number) {
  measuredContentHeights.delete(attachmentId);
  measuredContentHeights.set(attachmentId, height);
  if (measuredContentHeights.size > MAX_MEASURED_CONTENT_HEIGHTS) {
    const oldest = measuredContentHeights.keys().next().value;
    if (oldest !== undefined) measuredContentHeights.delete(oldest);
  }
}

/** The page height the tile's frame needs: just enough to fill the scaled-down box. */
function htmlRenderTileFrameHeight(reference: HtmlRenderReference, contentHeight?: number) {
  return Math.min(
    Math.ceil(ARTIFACT_TILE_THUMBNAIL_HEIGHT / TILE_SCALE),
    htmlRenderFrameHeight(reference, HTML_RENDER_COLUMN_WIDTH, contentHeight),
  );
}

/**
 * An agent's rendered page in the chat: a tile with a scaled-down live thumbnail. It opens in the
 * full-pane viewer beside the thread, or in a dialog where there is no thread to dock.
 */
export function HtmlRenderFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly createdAt?: string | undefined;
  readonly onFullscreenChange?: (fullscreen: boolean) => void;
}) {
  const gt = useGT();
  const { attachmentId, title } = props.htmlRender;
  const [contentHeight, setContentHeight] = useState(() =>
    measuredContentHeights.get(attachmentId),
  );
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName: htmlRenderFileName(title),
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  // The frame keeps the first URL it loads, so later mints do not reload the page.
  const [loaded, setLoaded] = useState<{ src: string; expiresAt: number } | null>(null);
  const assetUrl = useLongLivedAssetUrl(loaded === null ? props.environmentId : null, resource);
  if (loaded === null && assetUrl._tag === "Success") {
    setLoaded({ src: assetUrl.url, expiresAt: assetUrl.expiresAt });
  }
  const src = loaded?.src ?? null;
  const failed = loaded === null && assetUrl._tag === "Failure";
  const refresh = useAssetUrlRefresh(props.environmentId, resource);
  const [expandedSrc, setExpandedSrc] = useState<string | null>(null);
  const { onFullscreenChange } = props;
  const openDialog = async () => {
    const url =
      loaded !== null && loaded.expiresAt - Date.now() > MIN_URL_LIFE_MS
        ? loaded.src
        : await refresh().catch(() => null);
    if (url !== null) setExpandedSrc(url);
    else
      toastManager.add({
        type: "error",
        title: gt("Page unavailable"),
        description: gt("Reconnect to the environment and try again."),
      });
  };
  // Tied to the dialog's lifetime: unmounting while expanded must still release
  // the timeline's follow pin, which a close handler alone never reaches.
  const expanded = expandedSrc !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the parent's fullscreen pin while expanded and releases it on collapse or unmount
  useEffect(() => {
    if (!expanded) return;
    onFullscreenChange?.(true);
    return () => onFullscreenChange?.(false);
  }, [expanded, onFullscreenChange]);

  const thumbnail =
    src !== null ? (
      <span
        className="block origin-top-left"
        style={{
          width: HTML_RENDER_COLUMN_WIDTH,
          height: htmlRenderTileFrameHeight(props.htmlRender, contentHeight),
          transform: `scale(${TILE_SCALE})`,
        }}
      >
        <HtmlRenderDocument
          src={src}
          title={title}
          threadRef={props.threadRef}
          className="block size-full"
          containScroll
          onContentHeight={(height) => {
            rememberContentHeight(attachmentId, height);
            setContentHeight(height);
          }}
        />
      </span>
    ) : failed ? (
      <span className="flex size-full items-center justify-center p-2 text-center text-2xs text-muted-foreground">
        <T>
          Unable to load <Var>{title}</Var>
        </T>
      </span>
    ) : null;

  const threadRef = props.threadRef;
  return (
    <div data-html-render-tile={attachmentId}>
      {threadRef === undefined ? (
        <button
          type="button"
          aria-label={gt("Open {name}", { name: title })}
          disabled={src === null}
          className="my-1 flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card p-1.5 text-start"
          onClick={() => void openDialog()}
        >
          <span
            className="pointer-events-none relative block overflow-hidden rounded-lg border border-border/60 bg-background"
            style={{ width: ARTIFACT_TILE_THUMBNAIL_WIDTH, height: ARTIFACT_TILE_THUMBNAIL_HEIGHT }}
            inert
          >
            {thumbnail}
          </span>
          <span
            className="block truncate px-0.5 text-xs"
            style={{ maxWidth: ARTIFACT_TILE_THUMBNAIL_WIDTH }}
          >
            {title}
          </span>
        </button>
      ) : (
        <ArtifactTile
          item={{
            kind: "html-render",
            threadRef,
            htmlRender: props.htmlRender,
            ...(props.createdAt === undefined ? {} : { createdAt: props.createdAt }),
          }}
        >
          {thumbnail}
        </ArtifactTile>
      )}
      {expandedSrc !== null ? (
        <HtmlRenderDialog
          src={expandedSrc}
          htmlRender={props.htmlRender}
          threadRef={props.threadRef}
          onClose={() => setExpandedSrc(null)}
        />
      ) : null}
    </div>
  );
}
