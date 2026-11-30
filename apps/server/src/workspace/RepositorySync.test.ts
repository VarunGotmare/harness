import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as RepositorySync from "./RepositorySync.ts";
import { readRepositoryState } from "./repositoryState.ts";

const layer = RepositorySync.layer.pipe(
  // `sync` works on a path it is given; only the project passes read the store.
  Layer.provide(Layer.mock(ProjectStore.ProjectStoreV2)({})),
  Layer.provideMerge(
    GitVcsDriver.layer.pipe(
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-repo-sync-" })),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

// A remote with `main` and `release`, and a clone of it that is one commit behind on `main`.
const fixture = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const tmp = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-repo-sync-" }),
  );
  const run = (cwd: string, ...args: ReadonlyArray<string>) =>
    git
      .execute({ operation: "repository-sync-test", cwd, args })
      .pipe(Effect.map((result) => result.stdout.trim()));
  const commit = Effect.fnUntraced(function* (cwd: string, file: string, text: string) {
    yield* fileSystem.writeFileString(path.join(cwd, file), text);
    yield* run(cwd, "add", ".");
    yield* run(cwd, "commit", "-m", `${file}: ${text}`);
  });
  const upstream = path.join(tmp, "upstream");
  yield* fileSystem.makeDirectory(upstream);
  yield* run(upstream, "init", "-b", "main");
  yield* run(upstream, "config", "user.email", "sync@example.test");
  yield* run(upstream, "config", "user.name", "Sync");
  yield* commit(upstream, "README.md", "one\n");
  yield* run(upstream, "branch", "release");
  yield* run(tmp, "clone", "--quiet", upstream, "clone");
  const clone = path.join(tmp, "clone");
  yield* run(clone, "config", "user.email", "sync@example.test");
  yield* run(clone, "config", "user.name", "Sync");
  yield* commit(upstream, "README.md", "two\n");
  return { fileSystem, path, run, commit, upstream, clone };
});

it.layer(layer)("RepositorySync", (it) => {
  it.effect("fast-forwards a clean clone to its remote branch", () =>
    Effect.gen(function* () {
      const { fileSystem, path, run, upstream, clone } = yield* fixture;
      const sync = yield* RepositorySync.RepositorySync;
      const result = yield* sync.sync({ path: clone });
      assert.strictEqual(result.status, "updated");
      assert.strictEqual(result.currentBranch, "main");
      assert.isDefined(result.syncedAt);
      assert.strictEqual(
        yield* run(clone, "rev-parse", "HEAD"),
        yield* run(upstream, "rev-parse", "HEAD"),
      );
      assert.strictEqual(yield* fileSystem.readFileString(path.join(clone, "README.md")), "two\n");
      assert.strictEqual((yield* sync.sync({ path: clone })).status, "up-to-date");
    }).pipe(Effect.scoped),
  );

  it.effect("switches to the branch the folder follows", () =>
    Effect.gen(function* () {
      const { run, commit, upstream, clone } = yield* fixture;
      yield* run(upstream, "checkout", "--quiet", "release");
      yield* commit(upstream, "RELEASE.md", "ready\n");
      const sync = yield* RepositorySync.RepositorySync;
      const result = yield* sync.sync({ path: clone, branch: "release" });
      assert.strictEqual(result.status, "updated");
      assert.strictEqual(result.currentBranch, "release");
      assert.strictEqual(
        yield* run(clone, "rev-parse", "HEAD"),
        yield* run(upstream, "rev-parse", "release"),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a checkout with uncommitted changes where it is", () =>
    Effect.gen(function* () {
      const { fileSystem, path, run, clone } = yield* fixture;
      const before = yield* run(clone, "rev-parse", "HEAD");
      yield* fileSystem.writeFileString(path.join(clone, "README.md"), "mine\n");
      const result = yield* (yield* RepositorySync.RepositorySync).sync({
        path: clone,
        branch: "release",
      });
      assert.strictEqual(result.status, "kept");
      assert.strictEqual(result.currentBranch, "main");
      assert.strictEqual(yield* run(clone, "rev-parse", "HEAD"), before);
      assert.strictEqual(yield* fileSystem.readFileString(path.join(clone, "README.md")), "mine\n");
      // It still fetched, so the remote branch is current for anyone who reads it.
      assert.isDefined((yield* readRepositoryState(clone)).syncedAt);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps commits that are not on the remote", () =>
    Effect.gen(function* () {
      const { run, commit, clone } = yield* fixture;
      yield* commit(clone, "LOCAL.md", "only here\n");
      const before = yield* run(clone, "rev-parse", "HEAD");
      const result = yield* (yield* RepositorySync.RepositorySync).sync({ path: clone });
      assert.strictEqual(result.status, "kept");
      assert.strictEqual(yield* run(clone, "rev-parse", "HEAD"), before);
    }).pipe(Effect.scoped),
  );

  it.effect("reports a remote it cannot reach as failed", () =>
    Effect.gen(function* () {
      const { path, run, clone } = yield* fixture;
      yield* run(clone, "remote", "set-url", "origin", path.join(clone, "missing"));
      const result = yield* (yield* RepositorySync.RepositorySync).sync({ path: clone });
      assert.strictEqual(result.status, "failed");
      assert.isDefined(result.detail);
    }).pipe(Effect.scoped),
  );
});
