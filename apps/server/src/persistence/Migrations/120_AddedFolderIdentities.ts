import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The repository each folder a user added had when they added it, and each project root's.
 * `pending` rows are folders that were there before this table; the server reads their
 * repositories once, at its first start. Triggers drop a row as soon as its folder or root
 * goes, whoever removed it, so adding it back never revives an old entry.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS added_folder_identities (
      project_id TEXT NOT NULL,
      path TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      identity_json TEXT,
      PRIMARY KEY (project_id, kind, path)
    )
  `;
  yield* sql`
    INSERT OR IGNORE INTO added_folder_identities (project_id, path, kind, status)
    SELECT projects.project_id, CASE WHEN folder.type = 'object' THEN json_extract(folder.value, '$.path') END, 'folder', 'pending'
    FROM projection_projects AS projects,
      json_each(CASE WHEN json_valid(projects.tracked_folders_json)
        THEN projects.tracked_folders_json ELSE '[]' END) AS folder
    WHERE projects.deleted_at IS NULL
      AND CASE WHEN folder.type = 'object' THEN json_extract(folder.value, '$.path') END IS NOT NULL
      AND CASE WHEN folder.type = 'object' THEN COALESCE(json_extract(folder.value, '$.discovered'), 0) = 0 END
  `;
  yield* sql`
    INSERT OR IGNORE INTO added_folder_identities (project_id, path, kind, status)
    SELECT project_id, workspace_root, 'root', 'pending'
    FROM projection_projects
    WHERE deleted_at IS NULL
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS added_folder_identities_folders
    AFTER UPDATE OF tracked_folders_json ON projection_projects
    BEGIN
      DELETE FROM added_folder_identities
      WHERE project_id = NEW.project_id
        AND kind = 'folder'
        AND path NOT IN (
          SELECT CASE WHEN type = 'object' THEN json_extract(value, '$.path') END
          FROM json_each(CASE WHEN json_valid(NEW.tracked_folders_json)
            THEN NEW.tracked_folders_json ELSE '[]' END)
          WHERE CASE WHEN type = 'object' THEN json_extract(value, '$.path') END IS NOT NULL
            AND CASE WHEN type = 'object' THEN COALESCE(json_extract(value, '$.discovered'), 0) = 0 END
        );
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS added_folder_identities_root
    AFTER UPDATE OF workspace_root ON projection_projects
    WHEN NEW.workspace_root <> OLD.workspace_root
    BEGIN
      DELETE FROM added_folder_identities
      WHERE project_id = NEW.project_id AND kind = 'root';
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS added_folder_identities_deleted
    AFTER UPDATE OF deleted_at ON projection_projects
    WHEN NEW.deleted_at IS NOT NULL
    BEGIN
      DELETE FROM added_folder_identities WHERE project_id = NEW.project_id;
    END
  `;
});
