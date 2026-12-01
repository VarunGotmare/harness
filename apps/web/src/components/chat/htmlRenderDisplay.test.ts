import { describe, expect, it } from "vite-plus/test";

import {
  HTML_RENDER_INLINE_MAX_HEIGHT,
  HTML_RENDER_THUMBNAIL_HEIGHT,
  HTML_RENDER_THUMBNAIL_SCALE,
  htmlRenderDisplay,
  htmlRenderThumbnailFrameHeight,
} from "./htmlRenderDisplay";

const reference = (height: number) => ({ attachmentId: "a", title: "Page", height });

describe("htmlRenderDisplay", () => {
  it("keeps a small render inline", () => {
    expect(htmlRenderDisplay(reference(240), 728)).toBe("inline");
    expect(htmlRenderDisplay(reference(HTML_RENDER_INLINE_MAX_HEIGHT), 728)).toBe("inline");
  });

  it("shows a tall render as a card", () => {
    expect(htmlRenderDisplay(reference(HTML_RENDER_INLINE_MAX_HEIGHT + 1), 728)).toBe("card");
    expect(htmlRenderDisplay(reference(1800), 728)).toBe("card");
  });

  it("uses the live page height over the agent's", () => {
    expect(htmlRenderDisplay(reference(200), 728, 1800)).toBe("card");
    expect(htmlRenderDisplay(reference(1800), 728, 200)).toBe("inline");
  });

  it("uses the height measured at the column width", () => {
    const narrowTall = { ...reference(300), heights: [[375, 900] as const, [728, 300] as const] };
    expect(htmlRenderDisplay(narrowTall, 728)).toBe("inline");
    expect(htmlRenderDisplay(narrowTall, 375)).toBe("card");
  });

  it("stays a card once it is one", () => {
    expect(htmlRenderDisplay(reference(1800), 728, 200, "card")).toBe("card");
    expect(htmlRenderDisplay(reference(200), 728, undefined, "inline")).toBe("inline");
  });
});

describe("htmlRenderThumbnailFrameHeight", () => {
  it("is only as tall as the scaled-down box needs", () => {
    const fill = Math.ceil(HTML_RENDER_THUMBNAIL_HEIGHT / HTML_RENDER_THUMBNAIL_SCALE);
    expect(htmlRenderThumbnailFrameHeight(reference(1800))).toBe(fill);
    expect(htmlRenderThumbnailFrameHeight(reference(400))).toBe(Math.min(fill, 400));
  });
});
