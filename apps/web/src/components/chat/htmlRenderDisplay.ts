import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";

/**
 * A rendered page at most this tall (a single chart, a small table) stays inline in the chat.
 * Anything taller shows as a compact card with a thumbnail that opens the full page, so a long
 * page never drops a wall into the thread. When in doubt, a page is a card.
 */
export const HTML_RENDER_INLINE_MAX_HEIGHT = 320;

/** The card's thumbnail box. The page lays out at the reply column width and is scaled down. */
export const HTML_RENDER_THUMBNAIL_WIDTH = 208;
export const HTML_RENDER_THUMBNAIL_HEIGHT = 136;
export const HTML_RENDER_THUMBNAIL_SCALE = HTML_RENDER_THUMBNAIL_WIDTH / HTML_RENDER_COLUMN_WIDTH;

export type HtmlRenderDisplay = "inline" | "card";

/**
 * Whether a render shows inline or as a card. The live page's measured height wins over the
 * agent's when known. Once a render is a card it stays one, so a page that grows after load
 * does not flip back and forth under the reader.
 */
export function htmlRenderDisplay(
  reference: HtmlRenderReference,
  width: number,
  contentHeight?: number,
  previous?: HtmlRenderDisplay,
): HtmlRenderDisplay {
  if (previous === "card") return "card";
  return htmlRenderFrameHeight(reference, width, contentHeight) <= HTML_RENDER_INLINE_MAX_HEIGHT
    ? "inline"
    : "card";
}

/** The page height the thumbnail frame needs: just enough to fill the scaled-down box. */
export function htmlRenderThumbnailFrameHeight(
  reference: HtmlRenderReference,
  contentHeight?: number,
) {
  return Math.min(
    Math.ceil(HTML_RENDER_THUMBNAIL_HEIGHT / HTML_RENDER_THUMBNAIL_SCALE),
    htmlRenderFrameHeight(reference, HTML_RENDER_COLUMN_WIDTH, contentHeight),
  );
}
