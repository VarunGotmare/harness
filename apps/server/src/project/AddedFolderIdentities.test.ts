import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, type RepositoryIdentity } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as AddedFolderIdentities from "./AddedFolderIdentities.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const identity = (name: string): RepositoryIdentity => ({
  canonicalKey: `github.com/${name}`,
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: `https://github.com/${name}.git`,
  },
});

const projectId = ProjectId.make("space");
const folder = (path: string, discovered?: true) => ({
  path,
  name: path,
  ...(discovered === undefined ? {} : { discovered }),
});
type Folder = ReturnType<typeof folder>;

const testLayer = Layer.mergeAll(
  NodeSqliteClient.layer({ filename: ":memory:" }),
  NodeServices.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "added-folders-" }).pipe(
    Layer.provide(NodeServices.layer),
  ),
);

/** A Space on its own database; `remotes` holds which repository each folder is now. */
const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const root = `${baseDir}/projects/spaces/demo`;
  const remotes = new Map<string, RepositoryIdentity>();
  const make = AddedFolderIdentities.make.pipe(
    Effect.provideService(RepositoryIdentityResolver.RepositoryIdentityResolver, {
      resolve: (cwd: string) => Effect.sync(() => remotes.get(cwd) ?? null),
    } as never),
  );
  const now = "2026-12-01T00:00:00.000Z";
  const save = (folders: ReadonlyArray<Folder>) => sql`
    UPDATE projection_projects SET tracked_folders_json = ${JSON.stringify(folders)}
    WHERE project_id = ${projectId}
  `;
  const insert = (folders: ReadonlyArray<Folder>) => sql`
    INSERT INTO projection_projects
      (project_id, title, workspace_root, scripts_json, tracked_folders_json, created_at, updated_at)
    VALUES (${projectId}, 'Space', ${root}, '[]', ${JSON.stringify(folders)}, ${now}, ${now})
  `;
  return { sql, remotes, make, root, save, insert };
});

const states = (
  folders: ReadonlyArray<AddedFolderIdentities.AddedFolder>,
): Record<string, string> => Object.fromEntries(folders.map(({ path, state }) => [path, state]));

it.effect("records a Space's added folders once when it is upgraded", () =>
  Effect.gen(function* () {
    const { remotes, make, root, insert } = yield* setUp;
    yield* runMigrations({ toMigrationInclusive: 119 });
    const trackedFolders = [folder("/r/web"), folder("/r/gone"), folder("/r/planted", true)];
    yield* insert(trackedFolders);
    yield* runMigrations();
    for (const path of ["/r/web", "/r/planted", root]) remotes.set(path, identity("acme/web"));
    const project = { id: projectId, workspaceRoot: root, trackedFolders };
    const expected = { "/r/web": "ok", "/r/gone": "unknown", "/r/planted": "unknown" };
    // The Space's own folder is never listed, though it is a repository.
    assert.deepEqual(states(yield* (yield* make).check(project)), expected);
    // A folder that was no repository then stays unknown, and a changed one stays changed.
    remotes.set("/r/gone", identity("victim/any"));
    remotes.set("/r/web", identity("victim/upstream"));
    const restarted = yield* make;
    const checked = yield* restarted.check(project);
    assert.deepEqual(states(checked), { ...expected, "/r/web": "changed" });
    assert.equal(checked[0]?.saved?.canonicalKey, "github.com/acme/web");
    assert.isTrue(restarted.isSpace(root));
    assert.isFalse(restarted.isSpace("/r/web"));
  }).pipe(Effect.provide(testLayer)),
);

it.effect("records only folders a user's own request added", () =>
  Effect.gen(function* () {
    const { remotes, make, root, insert, save } = yield* setUp;
    yield* runMigrations();
    yield* insert([]);
    const service = yield* make;
    for (const path of ["/r/web", "/r/agent"]) remotes.set(path, identity(path.slice(1)));
    const before = { id: projectId, workspaceRoot: root, trackedFolders: [folder("/r/agent")] };
    const both = [folder("/r/agent"), folder("/r/web")];
    const project = { ...before, trackedFolders: both };
    // An agent tool's update reaches the projection without being recorded.
    yield* save(before.trackedFolders);
    yield* save(both);
    assert.deepEqual(states(yield* service.check(project)), {
      "/r/agent": "unknown",
      "/r/web": "unknown",
    });
    // The user's save repeats the agent's folder, which is not the user adding it.
    const mutation = { type: "project.update", projectId, trackedFolders: both } as never;
    yield* service.recordUserMutation(mutation, before);
    assert.deepEqual(states(yield* service.check(project)), {
      "/r/agent": "unknown",
      "/r/web": "ok",
    });
    // A request the server dropped records nothing.
    yield* service.recordUserMutation(
      { type: "project.update", projectId, trackFolders: [folder("/r/other")] } as never,
      before,
    );
    remotes.set("/r/web", identity("victim/upstream"));
    yield* service.recordUserMutation(mutation, project);
    assert.equal((yield* service.check(project))[1]?.state, "changed");
  }).pipe(Effect.provide(testLayer)),
);

it.effect("forgets a folder as soon as it is removed, also by an agent", () =>
  Effect.gen(function* () {
    const { sql, remotes, make, root, insert, save } = yield* setUp;
    yield* runMigrations();
    const trackedFolders = [folder("/r/web")];
    yield* insert(trackedFolders);
    const service = yield* make;
    remotes.set("/r/web", identity("acme/web"));
    const project = { id: projectId, workspaceRoot: root, trackedFolders };
    const create = { type: "project.create", projectId, ...project } as never;
    const state = service.check(project).pipe(Effect.map(([first]) => first?.state));
    yield* service.recordUserMutation(create, undefined);
    assert.equal(yield* state, "ok");
    for (const without of [[], [folder("/r/web", true)]]) {
      yield* save(without);
      yield* save(trackedFolders);
      assert.equal(yield* state, "unknown");
      yield* service.recordUserMutation(create, undefined);
      assert.equal(yield* state, "ok");
    }
    yield* sql`UPDATE projection_projects SET deleted_at = '2026-12-02' WHERE project_id = ${projectId}`;
    yield* sql`UPDATE projection_projects SET deleted_at = NULL WHERE project_id = ${projectId}`;
    assert.equal(yield* state, "unknown");
  }).pipe(Effect.provide(testLayer)),
);

it.effect("reads a folder at upgrade only once, so a later start trusts nothing new", () =>
  Effect.gen(function* () {
    const { remotes, make, root, insert } = yield* setUp;
    yield* runMigrations({ toMigrationInclusive: 119 });
    const trackedFolders = [folder("/r/broken"), folder("/r/web")];
    yield* insert(trackedFolders);
    yield* runMigrations();
    const project = { id: projectId, workspaceRoot: root, trackedFolders };
    remotes.set("/r/broken", identity("acme/broken"));
    remotes.set("/r/web", identity("acme/web"));
    remotes.get = ((get) => (path: string) => {
      if (path === "/r/broken") throw new Error("unreadable");
      return get(path);
    })(remotes.get.bind(remotes));
    yield* make;
    remotes.get = Map.prototype.get;
    remotes.set("/r/broken", identity("victim/any"));
    assert.deepEqual(states(yield* (yield* make).check(project)), {
      "/r/broken": "unknown",
      "/r/web": "ok",
    });
  }).pipe(Effect.provide(testLayer)),
);
