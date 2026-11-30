import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { listClaudeAgents, updateProjectMemory } from "./claudeAgents/ClaudeAgentFiles.ts";
import { publishVznArtifact } from "./vznArtifacts/VznArtifactFiles.ts";
import { ensureVznModsGuide } from "./vznMods/VznModFiles.ts";
import {
  isDefaultVznHome,
  resolveVznHomeShorthand,
  VznHomeDirectory,
  vznHomeDirectory,
} from "./vznHome.ts";

/** A fake user home and a separate T3CODE_HOME, both temporary. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const userHome = yield* fs.makeTempDirectoryScoped({ prefix: "vzn-home-user-" });
  const t3Home = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "vzn-home-dev-" }), "home");
  return { fs, path, userHome, t3Home, liveVzn: path.join(userHome, ".vzn") };
});

describe("server home", () => {
  it.effect("writes mods, artifacts, faces, notes and repos under T3CODE_HOME, never ~/.vzn", () =>
    Effect.gen(function* () {
      const { fs, path, userHome, t3Home, liveVzn } = yield* setup;
      yield* Effect.gen(function* () {
        assert.equal(yield* vznHomeDirectory, t3Home);
        assert.isFalse(yield* isDefaultVznHome);

        const guide = yield* ensureVznModsGuide();
        assert.equal(guide, path.join(t3Home, "mods", "README.md"));

        yield* publishVznArtifact("project-1", "thread-1", {
          command: "create",
          title: "Plan",
          type: "markdown",
          content: "# Plan",
        });
        assert.isTrue(yield* fs.exists(path.join(t3Home, "artifacts", "project-1")));

        yield* updateProjectMemory({
          projectId: "project-1",
          edit: { kind: "append", line: "Dev copies keep their own notes." },
        });
        assert.include(
          yield* fs.readFileString(path.join(t3Home, "project-notes", "project-1", "memory.md")),
          "Dev copies keep their own notes.",
        );

        const agents = yield* listClaudeAgents();
        assert.equal(agents.facesDirectory, path.join(t3Home, "faces"));
        assert.equal(agents.stylesDirectory, path.join(t3Home, "styles"));

        assert.equal(
          yield* resolveVznHomeShorthand("~/.vzn/repos/acme/app"),
          path.join(t3Home, "repos", "acme", "app"),
        );
        assert.equal(yield* resolveVznHomeShorthand("~/.vzn-dev/x"), "~/.vzn-dev/x");
        assert.equal(yield* resolveVznHomeShorthand("~/code/app"), "~/code/app");
      }).pipe(
        Effect.provideService(HostProcess.HomeDirectory, userHome),
        Effect.provideService(HostProcess.Environment, { T3CODE_HOME: t3Home }),
      );

      assert.isFalse(yield* fs.exists(liveVzn), "nothing may be written under the user's ~/.vzn");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("prefers the server's configured home over the environment", () =>
    Effect.gen(function* () {
      const { path, userHome, t3Home } = yield* setup;
      const configured = path.join(t3Home, "configured");
      const resolved = yield* vznHomeDirectory.pipe(
        Effect.provideService(VznHomeDirectory, configured),
        Effect.provideService(HostProcess.HomeDirectory, userHome),
        Effect.provideService(HostProcess.Environment, { T3CODE_HOME: t3Home }),
      );
      assert.equal(resolved, configured);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the installed app's default ~/.vzn layout unchanged", () =>
    Effect.gen(function* () {
      const { path, userHome, liveVzn } = yield* setup;
      yield* Effect.gen(function* () {
        assert.equal(yield* vznHomeDirectory, liveVzn);
        assert.isTrue(yield* isDefaultVznHome);
        assert.equal(
          yield* resolveVznHomeShorthand("~/.vzn/repos/acme/app"),
          path.join(liveVzn, "repos", "acme", "app"),
        );
      }).pipe(
        Effect.provideService(HostProcess.HomeDirectory, userHome),
        Effect.provideService(HostProcess.Environment, {}),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
