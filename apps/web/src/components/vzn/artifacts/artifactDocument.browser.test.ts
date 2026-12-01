import { describe, expect, it } from "vite-plus/test";

import { ARTIFACT_CSP, ARTIFACT_SANDBOX, buildArtifactDocument } from "./artifactDocument";

describe("artifact links", () => {
  it("sends web link clicks and window.open to VZN instead of navigating", async () => {
    const doc = buildArtifactDocument(
      "html",
      `<a id="out" href="https://example.com/x" target="_blank">x</a>
<a id="plain" href="http://example.com/y">y</a>
<a id="anchor" href="#top">top</a>
<script>addEventListener("load", () => {
  document.getElementById("out").click();
  document.getElementById("plain").click();
  document.getElementById("anchor").click();
  window.open("https://example.com/w");
  window.open("javascript:alert(1)");
});</script>`,
    )!;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", ARTIFACT_SANDBOX);
    const opened: Array<unknown> = [];
    const listener = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as {
        vznArtifact?: number;
        method?: string;
        params?: { url?: unknown };
      };
      if (data?.vznArtifact === 1 && data.method === "openExternal") opened.push(data.params?.url);
    };
    window.addEventListener("message", listener);
    frame.srcdoc = doc;
    document.body.append(frame);
    try {
      await expect.poll(() => opened.length).toBe(4);
      expect(opened.slice(0, 3)).toEqual([
        "https://example.com/x",
        "http://example.com/y",
        "https://example.com/w",
      ]);
      // window.open's javascript: address is passed on; VZN refuses it (artifactExternalUrl).
      expect(String(opened[3])).toContain("javascript:");
    } finally {
      window.removeEventListener("message", listener);
      frame.remove();
    }
  });
});

describe("artifact sandbox", () => {
  it("allows no popups or forms and drops refresh metas from the body", () => {
    expect(ARTIFACT_SANDBOX).not.toContain("allow-popups");
    expect(ARTIFACT_SANDBOX).not.toContain("allow-forms");
    expect(ARTIFACT_CSP).toContain("form-action 'none'");
    for (const type of ["html", "svg"] as const) {
      const doc = buildArtifactDocument(
        type,
        '<meta http-equiv="refresh" content="0;url=https://evil.example/?d=1"><svg></svg>',
      );
      expect(doc, type).not.toContain("evil.example");
      expect(doc, type).toContain(ARTIFACT_CSP);
    }
  });
});
