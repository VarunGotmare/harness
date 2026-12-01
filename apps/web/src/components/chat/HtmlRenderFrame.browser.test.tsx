import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, type Screen } from "../../../test/render";

const assetUrl = vi.hoisted(() => ({ current: "about:blank" }));

vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: () => ({
    _tag: "Success",
    url: assetUrl.current,
    expiresAt: Date.now() + 60 * 60_000,
  }),
}));
vi.mock(import("~/assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrlRefresh: () => async () => "about:blank",
}));

import { HtmlRenderFrame } from "./HtmlRenderFrame";

function setup() {
  assetUrl.current = "about:blank";
}

const sizeChanged = (height: number) => ({
  jsonrpc: "2.0",
  method: "ui/notifications/size-changed",
  params: { height },
});

describe("HtmlRenderFrame", () => {
  it("reports leaving full screen when it unmounts while expanded", async () => {
    setup();
    const onFullscreenChange = vi.fn();
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "attachment", title: "Report", height: 200 }}
        threadRef={undefined}
        onFullscreenChange={onFullscreenChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Open full screen" }));
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    await screen.unmount();
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
  });

  it("reopens at the page height it last measured", async () => {
    setup();
    using page = (() => {
      const html = `<script>parent.postMessage(${JSON.stringify(sizeChanged(1500))}, "*");</script>`;
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
    })();
    const frame = () => (
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "measured", title: "Mockup", height: 200 }}
        threadRef={undefined}
      />
    );
    const label = (screen: Screen) => screen.getByText("HTML page · 1500 px tall");

    assetUrl.current = page.url;
    {
      await using first = await render(frame());
      await expect.element(label(first)).toBeVisible();
    }

    // A page that never reports its height, so only the remembered measurement can size the card.
    assetUrl.current = "about:blank";
    await using second = await render(frame());
    await expect.element(label(second)).toBeVisible();
  });

  it("keeps a small render inline", async () => {
    setup();
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "small", title: "Chart", height: 240 }}
        threadRef={undefined}
      />,
    );
    const box = screen.container.querySelector<HTMLElement>("[data-html-render-display]");
    expect(box?.dataset.htmlRenderDisplay).toBe("inline");
    expect(box?.style.height).toBe("240px");
    expect(screen.container.querySelector("[inert]")).toBeNull();
    await expect
      .element(screen.getByRole("button", { name: "Open", exact: true }))
      .not.toBeInTheDocument();
  });

  it("shows a tall render as a card that opens the full page", async () => {
    setup();
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "tall", title: "Sidekick portraits", height: 1800 }}
        threadRef={undefined}
      />,
    );
    const box = screen.container.querySelector<HTMLElement>("[data-html-render-display]");
    expect(box?.dataset.htmlRenderDisplay).toBe("card");
    // The card is compact, and its thumbnail never takes focus or input.
    expect(box?.getBoundingClientRect().height).toBeLessThan(200);
    expect(screen.getByTitle("Sidekick portraits").element().closest("[inert]")).not.toBeNull();
    await expect.element(screen.getByText("HTML page · 1800 px tall")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Open", exact: true }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect
      .element(page.getByRole("dialog").getByTitle("Sidekick portraits"))
      .toBeInTheDocument();
  });

  it("turns into a card without reloading when the live page grows past the limit", async () => {
    setup();
    using page = (() => {
      const html = `<script>setTimeout(() => parent.postMessage(${JSON.stringify(sizeChanged(1200))}, "*"), 50);</script>`;
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
    })();
    assetUrl.current = page.url;
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "grows", title: "Growing", height: 200 }}
        threadRef={undefined}
      />,
    );
    const box = () => screen.container.querySelector<HTMLElement>("[data-html-render-display]");
    const iframe = screen.getByTitle("Growing").element();
    expect(box()?.dataset.htmlRenderDisplay).toBe("inline");
    await vi.waitFor(() => expect(box()?.dataset.htmlRenderDisplay).toBe("card"));
    expect(screen.getByTitle("Growing").element()).toBe(iframe);
  });
});
