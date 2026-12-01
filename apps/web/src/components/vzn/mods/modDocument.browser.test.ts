import { describe, expect, it } from "vite-plus/test";

import { buildModDocument, MOD_CSP } from "./modDocument";

describe("buildModDocument", () => {
  it("drops metas and bases anywhere in the page and blocks forms and frames", () => {
    const doc = buildModDocument(
      '<html><head><meta http-equiv="refresh" content="0;url=https://evil.example"></head><body><meta http-equiv="refresh" content="0;url=https://evil.example/?d=1"><base href="https://evil.example/"><p>hi</p></body></html>',
      { "--vzn-bg": "url(https://x)", "--vzn-fg": "#fff" },
    );
    expect(doc).not.toContain("evil.example");
    expect(doc).not.toContain("url(https://x)");
    expect(doc).toContain("--vzn-fg: #fff;");
    expect(doc.match(/http-equiv/g)?.length).toBe(1);
    expect(MOD_CSP).toContain("form-action 'none'");
    expect(MOD_CSP).toContain("frame-src 'none'");
  });
});
