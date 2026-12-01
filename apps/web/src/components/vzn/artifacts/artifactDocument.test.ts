import { describe, expect, it } from "vite-plus/test";

import {
  ARTIFACT_CSP,
  artifactExternalUrl,
  artifactFileName,
  buildArtifactDocument,
  makeArtifactCompleteLimiter,
  makeArtifactLinkCooldown,
  parseArtifactMessage,
  reactImports,
} from "./artifactDocument";

describe("buildArtifactDocument", () => {
  it("leaves types VZN draws itself to the app", () => {
    expect(buildArtifactDocument("markdown", "# Hi")).toBeNull();
    expect(buildArtifactDocument("mermaid", "graph TD; A-->B")).toBeNull();
  });

  it("embeds a React component as a string a closing script tag can't break", () => {
    const doc = buildArtifactDocument("react", 'export default () => <p>{"</script>"}</p>;');
    expect(doc).not.toContain('"</script>"');
    expect(doc).toContain("\\u003c/script>");
    expect(doc).toContain(ARTIFACT_CSP);
  });
});

describe("reactImports", () => {
  it("lists what a component imports", () => {
    expect(
      reactImports(
        "import React, { useState } from \"react\";\nimport { Bell } from 'lucide-react';",
      ),
    ).toEqual(["react", "lucide-react"]);
  });
});

describe("parseArtifactMessage", () => {
  it("reads requests and errors, and ignores anything else", () => {
    expect(
      parseArtifactMessage({ vznArtifact: 1, id: 1, method: "complete", params: { prompt: "hi" } }),
    ).toEqual({
      kind: "request",
      request: { id: 1, method: "complete", params: { prompt: "hi" } },
    });
    expect(parseArtifactMessage({ vznArtifact: 1, kind: "error", message: "boom" })).toEqual({
      kind: "error",
      message: "boom",
    });
    expect(parseArtifactMessage({ vznArtifact: 1, id: 2, method: "eval" })).toBeNull();
    expect(parseArtifactMessage({ vznMod: 1, id: 1, method: "get" })).toBeNull();
  });
});

describe("artifactFileName", () => {
  it("names a download after the title and type", () => {
    expect(artifactFileName("Launch plan", "markdown", undefined)).toBe("launch-plan.md");
    expect(artifactFileName("Parser", "code", "python")).toBe("parser.py");
  });
});

describe("makeArtifactCompleteLimiter", () => {
  const limits = { maxConcurrent: 2, maxPerMinute: 3, maxPromptChars: 10 };

  it("caps concurrent calls per artifact", () => {
    const limiter = makeArtifactCompleteLimiter(limits, () => 0);
    const first = limiter.begin("a", "hi");
    const second = limiter.begin("a", "hi");
    expect(first.ok && second.ok).toBe(true);
    const third = limiter.begin("a", "hi");
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.reason).toBe("busy");
    // Another artifact has its own count.
    expect(limiter.begin("b", "hi").ok).toBe(true);
    if (first.ok) {
      first.end();
      first.end();
    }
    expect(limiter.begin("a", "hi").ok).toBe(true);
  });

  it("caps calls per minute and frees them after a minute", () => {
    let now = 0;
    const limiter = makeArtifactCompleteLimiter(limits, () => now);
    for (let index = 0; index < 3; index += 1) {
      const call = limiter.begin("a", "hi");
      expect(call.ok).toBe(true);
      if (call.ok) call.end();
    }
    const refused = limiter.begin("a", "hi");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("rate");
    now = 60_001;
    expect(limiter.begin("a", "hi").ok).toBe(true);
  });

  it("refuses prompts over the size cap", () => {
    const call = makeArtifactCompleteLimiter(limits, () => 0).begin("a", "x".repeat(11));
    expect(call.ok).toBe(false);
    if (!call.ok) expect(call.reason).toBe("too-long");
  });
});

describe("artifactExternalUrl", () => {
  it("allows only plain http and https addresses", () => {
    expect(artifactExternalUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(artifactExternalUrl("http://example.com")).toBe("http://example.com/");
    for (const raw of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "t3code://app/",
      "mailto:a@b.c",
      "https://user:pass@example.com/",
      "not a url",
      `https://example.com/${"a".repeat(3000)}`,
      42,
    ]) {
      expect(artifactExternalUrl(raw), String(raw)).toBeNull();
    }
  });
});

describe("makeArtifactLinkCooldown", () => {
  it("refuses link requests for a few seconds after a cancel, per artifact", () => {
    let now = 0;
    const cooldown = makeArtifactLinkCooldown(5_000, () => now);
    expect(cooldown.coolingDown("a")).toBe(false);
    cooldown.cancelled("a");
    now = 4_999;
    expect(cooldown.coolingDown("a")).toBe(true);
    expect(cooldown.coolingDown("b")).toBe(false);
    now = 5_000;
    expect(cooldown.coolingDown("a")).toBe(false);
  });
});
