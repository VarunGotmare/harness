import type { ProjectTrackedFolder } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { isWithinRoot } from "./KnownWorkspaces.ts";

/** Where Add repository clones to (`<vzn home>/repos`). VZN owns these checkouts, so it keeps them current. */
const MANAGED_REPOSITORIES_DIR = "repos";

export interface RepositoryState {
  readonly currentBranch?: string;
  readonly syncedAt?: string;
}

/** Whether VZN keeps `folder` current on its own: it cloned it, or someone picked its branch. */
export const followsRemote = (
  path: Path.Path,
  vznHome: string,
  folder: Pick<ProjectTrackedFolder, "path" | "branch">,
) =>
  folder.branch !== undefined ||
  isWithinRoot(path, path.resolve(folder.path), path.join(vznHome, MANAGED_REPOSITORIES_DIR));

/**
 * The checked-out branch and the last fetch, read from `.git` without running Git, so a listing
 * of many folders stays cheap.
 */
export const readRepositoryState = Effect.fn("WorkspaceFolders.readRepositoryState")(function* (
  repositoryPath: string,
): Effect.fn.Return<RepositoryState, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const gitDir = path.join(repositoryPath, ".git");
  const head = yield* fileSystem
    .readFileString(path.join(gitDir, "HEAD"))
    .pipe(Effect.orElseSucceed(() => ""));
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(head.trim())?.[1];
  const fetched = yield* fileSystem.stat(path.join(gitDir, "FETCH_HEAD")).pipe(
    Effect.map((info) => Option.getOrUndefined(info.mtime)),
    Effect.orElseSucceed(() => undefined),
  );
  return {
    ...(branch === undefined ? {} : { currentBranch: branch }),
    ...(fetched === undefined ? {} : { syncedAt: fetched.toISOString() }),
  };
});
