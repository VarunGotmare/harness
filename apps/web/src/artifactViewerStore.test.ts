import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  type ArtifactPin,
  type ArtifactViewerItem,
  artifactViewerBadge,
  artifactViewerItemKey,
  rememberRecentArtifact,
  resolvePins,
  useArtifactViewerStore,
} from "./artifactViewerStore";
import { mergeSpaceOutputs } from "./components/vzn/spaceOutputs";

const threadRef = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("thread-1"));
const render = (attachmentId: string, createdAt: string): ArtifactViewerItem => ({
  kind: "html-render",
  threadRef,
  htmlRender: { attachmentId, title: "Report", height: 400 },
  createdAt,
});
const image: ArtifactViewerItem = {
  kind: "image",
  threadRef,
  path: "/repo/out/before-after.png",
  name: "before-after.png",
};
const pin = (overrides: Partial<ArtifactPin>): ArtifactPin => ({
  id: "pin",
  itemKey: artifactViewerItemKey(image),
  x: 0.5,
  y: 0.5,
  comment: "Fix this",
  revision: "r1",
  state: "pending",
  hostDrawn: true,
  ...overrides,
});

describe("artifactViewerItemKey", () => {
  it("keeps one identity for every render of a page in a thread", () => {
    expect(artifactViewerItemKey(render("a", "1"))).toBe(artifactViewerItemKey(render("b", "2")));
    expect(artifactViewerItemKey(render("a", "1"))).not.toBe(artifactViewerItemKey(image));
  });
});

describe("artifactViewerBadge", () => {
  it("names the file type", () => {
    expect(artifactViewerBadge(image)).toBe("PNG");
    expect(artifactViewerBadge({ ...image, path: "/a/photo.JPEG" })).toBe("JPG");
    expect(artifactViewerBadge({ ...image, path: "/a/noext" })).toBe("IMAGE");
    expect(artifactViewerBadge(render("a", "1"))).toBe("HTML");
    expect(
      artifactViewerBadge({
        kind: "artifact",
        threadRef,
        projectId: "p",
        artifactId: "a",
        title: "Doc",
        type: "markdown",
      }),
    ).toBe("MD");
  });
});

describe("resolvePins", () => {
  it("resolves pending pins once the file has another revision", () => {
    const pins = [pin({ id: "a" }), pin({ id: "b", itemKey: "other" })];
    expect(resolvePins(pins, artifactViewerItemKey(image), "r1")).toBe(pins);
    expect(resolvePins(pins, artifactViewerItemKey(image), null)).toBe(pins);
    const next = resolvePins(pins, artifactViewerItemKey(image), "r2");
    expect(next.map((entry) => entry.state)).toEqual(["resolved", "pending"]);
  });
});

describe("rememberRecentArtifact", () => {
  it("keeps one entry per item, newest first", () => {
    const first = rememberRecentArtifact([], render("a", "1"), 1);
    const withImage = rememberRecentArtifact(first, image, 2);
    expect(rememberRecentArtifact(withImage, image, 3)).toBe(withImage);
    const rerendered = rememberRecentArtifact(withImage, render("b", "2"), 4);
    expect(rerendered.map((entry) => entry.key)).toEqual([
      artifactViewerItemKey(render("b", "2")),
      artifactViewerItemKey(image),
    ]);
  });
});

describe("useArtifactViewerStore", () => {
  beforeEach(() => {
    useArtifactViewerStore.setState({ item: null, pins: [], recent: [], viewed: [] });
  });

  it("swaps the open page for its newer render and resolves its pins", () => {
    const store = useArtifactViewerStore.getState();
    store.open(render("a", "2026-12-01T10:00:00Z"));
    store.addPin(pin({ itemKey: artifactViewerItemKey(render("a", "")), revision: "a" }));
    store.noteArtifact(render("b", "2026-12-01T10:05:00Z"));
    const state = useArtifactViewerStore.getState();
    expect(state.item?.kind === "html-render" && state.item.htmlRender.attachmentId).toBe("b");
    expect(state.pins[0]?.state).toBe("resolved");
  });

  it("does not go back to an older render the chat shows again", () => {
    const store = useArtifactViewerStore.getState();
    store.open(render("b", "2026-12-01T10:05:00Z"));
    store.noteArtifact(render("a", "2026-12-01T10:00:00Z"));
    const state = useArtifactViewerStore.getState();
    expect(state.item?.kind === "html-render" && state.item.htmlRender.attachmentId).toBe("b");
  });

  it("pins and unpins an item to the home strip", () => {
    useArtifactViewerStore.getState().togglePinned(image);
    expect(useArtifactViewerStore.getState().pinned.map((entry) => entry.key)).toEqual([
      artifactViewerItemKey(image),
    ]);
    useArtifactViewerStore.getState().togglePinned(image);
    expect(useArtifactViewerStore.getState().pinned).toEqual([]);
  });
});

describe("mergeSpaceOutputs", () => {
  it("lists the Space's outputs newest first, once each", () => {
    const outside = {
      ...image,
      threadRef: scopeThreadRef(threadRef.environmentId, ThreadId.make("x")),
    };
    const outputs = mergeSpaceOutputs({
      artifacts: [],
      recent: [
        { key: artifactViewerItemKey(image), item: image, seenAt: 10 },
        { key: artifactViewerItemKey(outside), item: outside, seenAt: 30 },
        {
          key: artifactViewerItemKey(render("a", "")),
          item: render("a", "1970-01-01T00:00:00.020Z"),
          seenAt: 5,
        },
      ],
      pinned: [{ key: artifactViewerItemKey(image), item: image, seenAt: 1 }],
      threadIds: new Set(["thread-1"]),
    });
    // The pinned image leads; the rest follow newest first.
    expect(outputs.map((output) => output.item.kind)).toEqual(["image", "html-render"]);
  });
});
