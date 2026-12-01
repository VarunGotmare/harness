import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { T, useGT, Var } from "gt-react";
import { FileCodeIcon, Maximize2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { useAssetUrlRefresh } from "~/assets/assetUrls";
import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { HtmlRenderDialog } from "./HtmlRenderDialog";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  HTML_RENDER_THUMBNAIL_HEIGHT,
  HTML_RENDER_THUMBNAIL_SCALE,
  HTML_RENDER_THUMBNAIL_WIDTH,
  htmlRenderDisplay,
  htmlRenderThumbnailFrameHeight,
  type HtmlRenderDisplay,
} from "./htmlRenderDisplay";

const MIN_URL_LIFE_MS = 5 * 60_000;
const MAX_MEASURED_CONTENT_HEIGHTS = 200;

// The height each render's page last reported, so a remounted frame opens at it before its page loads.
const measuredContentHeights = new Map<string, number>();

function rememberContentHeight(attachmentId: string, height: number) {
  measuredContentHeights.delete(attachmentId);
  measuredContentHeights.set(attachmentId, height);
  if (measuredContentHeights.size > MAX_MEASURED_CONTENT_HEIGHTS) {
    const oldest = measuredContentHeights.keys().next().value;
    if (oldest !== undefined) measuredContentHeights.delete(oldest);
  }
}

export function HtmlRenderFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly onFullscreenChange?: (fullscreen: boolean) => void;
}) {
  const gt = useGT();
  const { attachmentId, title } = props.htmlRender;
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  const observeBox = (box: HTMLDivElement) => {
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  };
  // Client fonts can exceed the server-measured height and cause nested scrolling.
  const [contentHeight, setContentHeight] = useState(() =>
    measuredContentHeights.get(attachmentId),
  );
  const height = htmlRenderFrameHeight(props.htmlRender, width, contentHeight);
  // Tall pages show as a card that opens the page; see HTML_RENDER_INLINE_MAX_HEIGHT.
  const [display, setDisplay] = useState<HtmlRenderDisplay>(() =>
    htmlRenderDisplay(props.htmlRender, width, contentHeight),
  );
  const nextDisplay = htmlRenderDisplay(props.htmlRender, width, contentHeight, display);
  if (nextDisplay !== display) setDisplay(nextDisplay);
  const card = nextDisplay === "card";
  const fileName = htmlRenderFileName(title);
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName,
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
  const open = async () => {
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
  // Tied to the viewer's lifetime: unmounting while expanded must still release
  // the timeline's follow pin, which a close handler alone never reaches.
  const expanded = expandedSrc !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the parent's fullscreen pin while expanded and releases it on collapse or unmount
  useEffect(() => {
    if (!expanded) return;
    onFullscreenChange?.(true);
    return () => onFullscreenChange?.(false);
  }, [expanded, onFullscreenChange]);

  const page =
    src !== null ? (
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
        onFullscreenChange={onFullscreenChange}
      />
    ) : failed ? (
      <p className="flex size-full items-center justify-center text-muted-foreground text-xs">
        <T>
          Unable to load <Var>{title}</Var>
        </T>
      </p>
    ) : null;

  // Both layouts keep the document at the same place in the tree, so a page that grows past the
  // inline limit after load turns into a card without reloading.
  return (
    <div
      ref={observeBox}
      className="group/html-render relative"
      data-html-render-display={nextDisplay}
      style={card ? undefined : { height }}
    >
      <div
        className={
          card
            ? "flex min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-card p-2 text-card-foreground"
            : "size-full"
        }
      >
        <div
          className={
            card
              ? "relative shrink-0 cursor-pointer overflow-hidden rounded-lg border border-border/60 bg-background"
              : "size-full"
          }
          style={
            card
              ? { width: HTML_RENDER_THUMBNAIL_WIDTH, height: HTML_RENDER_THUMBNAIL_HEIGHT }
              : undefined
          }
          onClick={card && src !== null ? () => void open() : undefined}
          aria-hidden={card || undefined}
        >
          {/* The thumbnail is a scaled-down live page; inert, so it never takes focus or input. */}
          <div
            className={card ? "pointer-events-none origin-top-left" : "size-full"}
            inert={card}
            style={
              card
                ? {
                    width: HTML_RENDER_COLUMN_WIDTH,
                    height: htmlRenderThumbnailFrameHeight(props.htmlRender, contentHeight),
                    transform: `scale(${HTML_RENDER_THUMBNAIL_SCALE})`,
                  }
                : undefined
            }
          >
            {page}
          </div>
        </div>
        {card ? (
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 py-1">
            <div className="flex min-w-0 max-w-full items-center gap-1.5">
              <FileCodeIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium text-sm">{title}</span>
            </div>
            <span className="text-muted-foreground text-xs">
              {gt("HTML page · {height} px tall", { height: Math.round(height) })}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="mt-1"
              disabled={src === null}
              onClick={() => void open()}
            >
              <Maximize2Icon />
              <T>Open</T>
            </Button>
          </div>
        ) : null}
      </div>
      {!card && src !== null ? (
        <div className="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                aria-label={gt("Open full screen")}
                size="icon-xs"
                variant="glass"
                onClick={() => void open()}
              />
            }
            label={
              <>
                <T>Open full screen</T>
              </>
            }
            side="left"
          >
            <Maximize2Icon className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      ) : null}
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
