import { describe, expect, it } from "vite-plus/test";

import { ARTIFACT_CSP, ARTIFACT_SANDBOX, buildArtifactDocument } from "./artifactDocument";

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
