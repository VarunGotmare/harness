/**
 * Which repository each folder a user added to a project was when they added it. A Space's main
 * chat changes pull requests only in these, so a remote an agent edits, or a folder one adds,
 * widens nothing. Only requests a user's client makes record here; agent tools and folder
 * discovery never do. Migration 120's triggers drop a row when its folder goes.
 */
import {
  type OrchestrationProjectShell,
  type ProjectId,
  type ProjectMutation,
  RepositoryIdentity,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import * as ServerConfig from "../config.ts";
import { isSpaceFolder } from "../orchestration-v2/spaceUpdates.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

export interface AddedFolder {
  readonly path: string;
  /** What the folder was when the user added it; null when that is not known. */
  readonly saved: RepositoryIdentity | null;
  readonly current: RepositoryIdentity | null;
  /** `changed`: its remote is no longer the one the user added. */
  readonly state: "ok" | "unknown" | "changed";
}

type ProjectFolders = Pick<OrchestrationProjectShell, "id" | "workspaceRoot" | "trackedFolders">;

export class AddedFolderIdentities extends Context.Service<
  AddedFolderIdentities,
  {
    /** Records what a user's own project request added, given the project before it. */
    readonly recordUserMutation: (
      mutation: ProjectMutation,
      before: ProjectFolders | undefined,
    ) => Effect.Effect<void>;
    /** Records the root of a project a user created, such as a finished clone. */
    readonly recordRoot: (projectId: ProjectId, workspaceRoot: string) => Effect.Effect<void>;
    /** The project's folders against what was saved for them. A Space's own folder never counts. */
    readonly check: (
      project: ProjectFolders,
    ) => Effect.Effect<ReadonlyArray<AddedFolder>, SqlError>;
    /** True when the project's root is a folder VZN made for a Space. */
    readonly isSpace: (workspaceRoot: string) => boolean;
  }
>()("t3/project/AddedFolderIdentities") {}

const IdentityJson = Schema.fromJsonString(RepositoryIdentity);
const encodeIdentity = Schema.encodeEffect(IdentityJson);
const decodeIdentity = Schema.decodeUnknownOption(IdentityJson);

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const resolver = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const projectsRoot = path.resolve(config.baseDir, "projects");
  const isSpace = (workspaceRoot: string) => isSpaceFolder(workspaceRoot, projectsRoot);

  const readNow = (folder: string) => resolver.resolve(folder, { refresh: true });

  const logged = <E>(effect: Effect.Effect<unknown, E>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not record an added folder's repository", cause),
      ),
      Effect.asVoid,
    );

  // Runs before any agent does, so what it reads is what the user had. It tries once: after a
  // failure or a crash agents have run, so a folder it did not read stays unknown.
  const finishUpgrade = Effect.gen(function* () {
    const rows = yield* sql<{ readonly path: string }>`
      UPDATE added_folder_identities SET status = 'unknown' WHERE status = 'pending' RETURNING path
    `;
    yield* Effect.forEach(
      new Set(rows.map((row) => row.path)),
      (folder) =>
        logged(
          Effect.gen(function* () {
            const identity = yield* readNow(folder);
            if (identity === null) return;
            const json = yield* encodeIdentity(identity);
            yield* sql`
              UPDATE added_folder_identities
              SET status = 'recorded', identity_json = ${json}
              WHERE path = ${folder} AND status = 'unknown'
            `;
          }),
        ),
      { concurrency: 4, discard: true },
    );
  }).pipe(logged);
  yield* finishUpgrade;

  // The WHERE keeps a folder removed while its repository was read from being recorded.
  const recordFolder = Effect.fn("AddedFolderIdentities.recordFolder")(function* (
    projectId: ProjectId,
    folder: string,
  ) {
    const identity = yield* readNow(folder);
    if (identity === null) return;
    const json = yield* encodeIdentity(identity);
    yield* sql`
        INSERT OR REPLACE INTO added_folder_identities
          (project_id, path, kind, status, identity_json)
        SELECT ${projectId}, ${folder}, 'folder', 'recorded', ${json}
        WHERE EXISTS (
          SELECT 1 FROM projection_projects AS projects,
            json_each(CASE WHEN json_valid(projects.tracked_folders_json)
              THEN projects.tracked_folders_json ELSE '[]' END) AS folder
          WHERE projects.project_id = ${projectId}
            AND projects.deleted_at IS NULL
            AND CASE WHEN folder.type = 'object'
              THEN json_extract(folder.value, '$.path') END = ${folder}
            AND CASE WHEN folder.type = 'object'
              THEN COALESCE(json_extract(folder.value, '$.discovered'), 0) = 0 END
        )
      `;
  });

  const recordRootRow = Effect.fn("AddedFolderIdentities.recordRootRow")(function* (
    projectId: ProjectId,
    workspaceRoot: string,
  ) {
    const identity = yield* readNow(workspaceRoot);
    if (identity === null) return;
    const json = yield* encodeIdentity(identity);
    yield* sql`
        INSERT OR REPLACE INTO added_folder_identities
          (project_id, path, kind, status, identity_json)
        SELECT ${projectId}, workspace_root, 'root', 'recorded', ${json}
        FROM projection_projects
        WHERE project_id = ${projectId}
          AND workspace_root = ${workspaceRoot}
          AND deleted_at IS NULL
      `;
  });

  const recordRoot: AddedFolderIdentities["Service"]["recordRoot"] = (projectId, workspaceRoot) =>
    logged(recordRootRow(projectId, workspaceRoot));

  const recordUserMutation: AddedFolderIdentities["Service"]["recordUserMutation"] = Effect.fn(
    "AddedFolderIdentities.recordUserMutation",
  )(function* (mutation, before) {
    if (mutation.type !== "project.create" && mutation.type !== "project.update") return;
    const listed: NonNullable<ProjectFolders["trackedFolders"]> =
      mutation.type === "project.create"
        ? (mutation.trackedFolders ?? [])
        : [...(mutation.trackedFolders ?? []), ...(mutation.trackFolders ?? [])];
    // A folder already there keeps what was saved for it, also when an agent added it.
    const had = new Set(
      (before?.trackedFolders ?? [])
        .filter((folder) => folder.discovered !== true)
        .map((folder) => folder.path),
    );
    const added = new Set(
      listed
        .filter((folder) => folder.discovered !== true)
        .map((folder) => path.resolve(folder.path))
        .filter((folder) => !had.has(folder)),
    );
    yield* Effect.forEach(added, (folder) => logged(recordFolder(mutation.projectId, folder)), {
      concurrency: 4,
      discard: true,
    });
    if (mutation.workspaceRoot !== undefined) {
      const [row] = yield* sql<{ readonly workspaceRoot: string }>`
        SELECT workspace_root AS "workspaceRoot" FROM projection_projects
        WHERE project_id = ${mutation.projectId}
      `.pipe(Effect.orElseSucceed(() => []));
      if (row !== undefined && row.workspaceRoot !== before?.workspaceRoot) {
        yield* recordRoot(mutation.projectId, row.workspaceRoot);
      }
    }
  });

  const check: AddedFolderIdentities["Service"]["check"] = Effect.fn("AddedFolderIdentities.check")(
    function* (project) {
      const rows = yield* sql<{
        readonly path: string;
        readonly kind: string;
        readonly identityJson: string | null;
      }>`
        SELECT path, kind, identity_json AS "identityJson"
        FROM added_folder_identities
        WHERE project_id = ${project.id} AND status = 'recorded'
      `;
      const folders = [
        ...(project.trackedFolders ?? []).map((folder) => ({ path: folder.path, kind: "folder" })),
        ...(isSpace(project.workspaceRoot) ? [] : [{ path: project.workspaceRoot, kind: "root" }]),
      ];
      return yield* Effect.forEach(
        folders,
        (folder) =>
          Effect.gen(function* () {
            const row = rows.find(
              ({ path: at, kind }) => at === folder.path && kind === folder.kind,
            );
            const saved = Option.getOrNull(decodeIdentity(row?.identityJson ?? null));
            const current = yield* readNow(folder.path);
            const state: AddedFolder["state"] =
              saved === null
                ? "unknown"
                : current?.canonicalKey === saved.canonicalKey
                  ? "ok"
                  : "changed";
            return { path: folder.path, saved, current, state };
          }),
        { concurrency: 4 },
      );
    },
  );

  return AddedFolderIdentities.of({ recordUserMutation, recordRoot, check, isSpace });
});

export const layer = Layer.effect(AddedFolderIdentities, make);
