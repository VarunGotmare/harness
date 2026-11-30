import { describe, expect, it } from "vite-plus/test";

import {
  ARTIFACT_CSP,
  artifactFileName,
  buildArtifactDocument,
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
