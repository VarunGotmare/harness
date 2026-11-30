import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { describe, expect, it } from "vite-plus/test";

import {
  applyArtifactUpdate,
  artifactSlug,
  listVznArtifacts,
  publishVznArtifact,
  readVznArtifact,
  saveVznArtifact,
} from "./VznArtifactFiles.ts";

describe("artifactSlug", () => {
  it("makes an id from the title and avoids ones already taken", () => {
    expect(artifactSlug("Launch Tracker!", new Set())).toBe("launch-tracker");
    expect(artifactSlug("Launch tracker", new Set(["launch-tracker"]))).toBe("launch-tracker-2");
    expect(artifactSlug("✨", new Set())).toBe("artifact");
  });
});

describe("applyArtifactUpdate", () => {
  it("replaces the one place old_str appears", () => {
    expect(applyArtifactUpdate("a b c", "b", "B")).toEqual({ content: "a B c" });
  });

  it("refuses a missing or repeated old_str", () => {
    expect(applyArtifactUpdate("a b c", "x", "y")).toHaveProperty("error");
    expect(applyArtifactUpdate("a a", "a", "b")).toHaveProperty("error");
  });
});

describe("artifact versions", () => {
  const swapHome = (home: string | undefined) => {
    const previous = process.env.HOME;
    process.env.HOME = home;
    return previous;
  };
  const withTempHome = Effect.acquireRelease(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return swapHome(yield* fs.makeTempDirectoryScoped({ prefix: "vzn-artifacts-" }));
    }),
    (previous) => Effect.sync(() => swapHome(previous)),
  );

  effectIt.layer(NodeServices.layer)((it) => {
    it.effect("creates, updates, rewrites and restores, keeping every version", () =>
      Effect.gen(function* () {
        yield* withTempHome;
        const created = yield* publishVznArtifact("project-1", "thread-1", {
          command: "create",
          title: "Launch plan",
          type: "markdown",
          content: "# Plan\n\nShip it.",
        });
        expect(created).toMatchObject({ id: "launch-plan", version: 1, type: "markdown" });

        const updated = yield* publishVznArtifact("project-1", "thread-1", {
          command: "update",
          id: "launch-plan",
          old_str: "Ship it.",
          new_str: "Ship it on Friday.",
        });
        expect(updated.version).toBe(2);

        yield* publishVznArtifact("project-1", "thread-2", {
          command: "rewrite",
          id: "launch-plan",
          content: "# New plan",
        });
        const latest = yield* readVznArtifact({ projectId: "project-1", id: "launch-plan" });
        expect(latest.content).toBe("# New plan");
        expect(latest.artifact?.versions.map((version) => version.change)).toEqual([
          "create",
          "update",
          "rewrite",
        ]);

        const second = yield* readVznArtifact({
          projectId: "project-1",
          id: "launch-plan",
          version: 2,
        });
        expect(second.content).toBe("# Plan\n\nShip it on Friday.");
        const restored = yield* saveVznArtifact({
          projectId: "project-1",
          id: "launch-plan",
          content: second.content ?? "",
          change: "restore",
        });
        expect(restored.version).toBe(4);

        const { artifacts } = yield* listVznArtifacts({ projectId: "project-1" });
        expect(artifacts).toHaveLength(1);
        expect(artifacts[0]?.versions.at(-1)).toMatchObject({ by: "user", change: "restore" });
      }).pipe(Effect.scoped),
    );

    it.effect("refuses an update whose old_str does not match", () =>
      Effect.gen(function* () {
        yield* withTempHome;
        yield* publishVznArtifact("project-1", "thread-1", {
          command: "create",
          title: "Page",
          type: "html",
          content: "<p>Hi</p>",
        });
        const error = yield* Effect.flip(
          publishVznArtifact("project-1", "thread-1", {
            command: "update",
            id: "page",
            old_str: "<p>Bye</p>",
            new_str: "x",
          }),
        );
        expect(String(error.message)).toMatch(/does not appear/);
      }).pipe(Effect.scoped),
    );
  });
});
