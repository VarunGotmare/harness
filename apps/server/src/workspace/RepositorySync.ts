import type {
  ProjectId,
  ProjectTrackedFolder,
  WorkspaceSyncFolderResult,
  WorkspaceSyncStatus,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { followsRemote, readRepositoryState } from "./repositoryState.ts";
import { vznHomeDirectory } from "../vznHome.ts";
import { projectFolders } from "./WorkspaceFolders.ts";

// Before a turn: a fetch this recent is current enough, and the turn waits at most this long.
const TURN_SYNC_MAX_AGE = Duration.minutes(5);
const TURN_SYNC_WAIT = Duration.seconds(20);
const FETCH_TIMEOUT_MS = 60_000;
const LOCAL_TIMEOUT_MS = 15_000;
const SYNC_CONCURRENCY = 4;
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", LANGUAGE: "C" } satisfies NodeJS.ProcessEnv;

export class RepositorySync extends Context.Service<
  RepositorySync,
  {
    /**
     * Fetches the repository's remote, switches to `branch` when one is given, and fast-forwards
     * the checkout. Nothing local is ever lost: changes or commits that are not on the remote keep
     * the checkout where it is. Never fails; a failure is a `failed` result.
     */
    readonly sync: (input: {
      readonly path: string;
      readonly branch?: string | undefined;
    }) => Effect.Effect<WorkspaceSyncFolderResult>;
    /**
     * Syncs the project's folders VZN keeps current that have not fetched within `maxAge`, waiting
     * at most a short while so a slow remote never holds up a turn.
     */
    readonly syncProject: (input: {
      readonly projectId: ProjectId;
      readonly maxAge?: Duration.Duration;
    }) => Effect.Effect<void>;
    /** `syncProject` for every project, for the periodic background pass. */
    readonly syncAllProjects: Effect.Effect<void>;
  }
>()("t3/workspace/RepositorySync") {}

const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // One sync per repository at a time: two threads starting together share the first one's fetch.
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (key: string) => {
    let lock = locks.get(key);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(key, lock);
    }
    return lock;
  };

  const run = (cwd: string, args: ReadonlyArray<string>, timeoutMs = LOCAL_TIMEOUT_MS) =>
    git
      .execute({
        operation: "RepositorySync.sync",
        cwd,
        args,
        env: GIT_ENV,
        allowNonZeroExit: true,
        timeoutMs,
        maxOutputBytes: 64 * 1024,
      })
      .pipe(
        Effect.map((result) => ({
          ok: result.exitCode === 0,
          stdout: result.stdout.trim(),
          stderr: result.stderr.trim(),
        })),
        Effect.orElseSucceed(() => ({ ok: false, stdout: "", stderr: "Git did not finish." })),
      );

  const withState = Effect.fnUntraced(function* (
    repositoryPath: string,
    status: WorkspaceSyncStatus,
    detail?: string,
  ) {
    const state = yield* readRepositoryState(repositoryPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    return {
      path: repositoryPath,
      status,
      ...(detail === undefined ? {} : { detail }),
      ...state,
    } satisfies WorkspaceSyncFolderResult;
  });

  // The last line Git wrote, minus any credentials a remote URL carried.
  const gitReason = (stderr: string) =>
    (stderr.split("\n").findLast((line) => line.trim() !== "") ?? "")
      .replace(/^(fatal|error): /, "")
      .replace(/(\/\/)[^/@\s]+@/g, "$1")
      .trim();

  const syncUnlocked = Effect.fnUntraced(function* (repositoryPath: string, branch?: string) {
    const topLevel = yield* run(repositoryPath, ["rev-parse", "--show-toplevel"]);
    if (!topLevel.ok) return yield* withState(repositoryPath, "failed", "Not a Git repository.");
    const origin = yield* run(repositoryPath, ["remote", "get-url", "origin"]);
    if (!origin.ok) {
      return yield* withState(repositoryPath, "kept", "It has no remote to sync from.");
    }
    const fetched = yield* run(
      repositoryPath,
      ["fetch", "--prune", "--no-tags", "--quiet", "origin"],
      FETCH_TIMEOUT_MS,
    );
    if (!fetched.ok) {
      return yield* withState(
        repositoryPath,
        "failed",
        gitReason(fetched.stderr) || "Could not fetch from the remote.",
      );
    }

    const current = (yield* run(repositoryPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]))
      .stdout;
    const target = branch ?? (current === "" ? undefined : current);
    if (target === undefined) {
      return yield* withState(repositoryPath, "kept", "No branch is checked out.");
    }
    const remoteRef = `refs/remotes/origin/${target}`;
    if (!(yield* run(repositoryPath, ["rev-parse", "--verify", "--quiet", remoteRef])).ok) {
      return yield* withState(
        repositoryPath,
        current === target ? "up-to-date" : "kept",
        `The remote has no branch named ${target}.`,
      );
    }
    const changes = yield* run(repositoryPath, ["status", "--porcelain", "--untracked-files=no"]);
    if (changes.stdout !== "") {
      return yield* withState(repositoryPath, "kept", "It has changes that are not committed.");
    }
    // Commits on no remote branch would be left behind by a switch or lost to a reset.
    const unpushed = yield* run(repositoryPath, [
      "rev-list",
      "--count",
      "HEAD",
      "--not",
      "--remotes=origin",
    ]);
    if (unpushed.stdout !== "0") {
      return yield* withState(repositoryPath, "kept", "It has commits that are not on the remote.");
    }

    if (current !== target) {
      const hasLocal = (yield* run(repositoryPath, [
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/heads/${target}`,
      ])).ok;
      const switched = yield* run(
        repositoryPath,
        hasLocal
          ? ["checkout", "--quiet", target]
          : ["checkout", "--quiet", "--track", "-b", target, `origin/${target}`],
      );
      if (!switched.ok) {
        return yield* withState(
          repositoryPath,
          "kept",
          gitReason(switched.stderr) || `Could not switch to ${target}.`,
        );
      }
    }

    const before = (yield* run(repositoryPath, ["rev-parse", "HEAD"])).stdout;
    const merged = yield* run(repositoryPath, ["merge", "--ff-only", "--quiet", remoteRef]);
    if (!merged.ok) {
      return yield* withState(
        repositoryPath,
        "kept",
        `Its ${target} branch has gone a different way from the remote one.`,
      );
    }
    const after = (yield* run(repositoryPath, ["rev-parse", "HEAD"])).stdout;
    yield* git.invalidateRefs(repositoryPath);
    return yield* withState(
      repositoryPath,
      before === after && current === target ? "up-to-date" : "updated",
    );
  });

  const sync: RepositorySync["Service"]["sync"] = Effect.fn("RepositorySync.sync")(
    function* (input) {
      const repositoryPath = path.resolve(input.path);
      return yield* lockFor(repositoryPath).withPermits(1)(
        syncUnlocked(repositoryPath, input.branch),
      );
    },
  );

  const isStale = Effect.fnUntraced(function* (repositoryPath: string, maxAge: Duration.Duration) {
    const state = yield* readRepositoryState(repositoryPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    if (state.syncedAt === undefined) return true;
    const now = yield* Clock.currentTimeMillis;
    return now - Date.parse(state.syncedAt) >= Duration.toMillis(maxAge);
  });

  const syncFolders = Effect.fnUntraced(function* (
    folders: ReadonlyArray<ProjectTrackedFolder>,
    maxAge: Duration.Duration,
  ) {
    const vznHome = yield* vznHomeDirectory.pipe(Effect.provideService(Path.Path, path));
    yield* Effect.forEach(
      folders.filter((folder) => followsRemote(path, vznHome, folder)),
      (folder) =>
        Effect.gen(function* () {
          if (
            !(yield* fileSystem
              .exists(path.join(folder.path, ".git"))
              .pipe(Effect.orElseSucceed(() => false)))
          ) {
            return;
          }
          if (!(yield* isStale(folder.path, maxAge))) return;
          const result = yield* sync({ path: folder.path, branch: folder.branch });
          if (result.status === "failed" || result.status === "kept") {
            yield* Effect.logDebug("Repository sync left the checkout as it was", result);
          }
        }),
      { concurrency: SYNC_CONCURRENCY, discard: true },
    );
  });

  const foldersOfProject = (project: {
    readonly workspaceRoot: string;
    readonly trackedFolders?: ReadonlyArray<ProjectTrackedFolder> | undefined;
  }) =>
    projectFolders({
      workspaceRoot: project.workspaceRoot,
      trackedFolders: project.trackedFolders ?? [],
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      // A project opened on a managed clone follows it too.
      Effect.map((folders) => [
        { path: project.workspaceRoot, name: path.basename(project.workspaceRoot) },
        ...folders,
      ]),
    );

  const syncProject: RepositorySync["Service"]["syncProject"] = Effect.fn(
    "RepositorySync.syncProject",
  )(function* (input) {
    const project = yield* projects.get(input.projectId).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(project)) return;
    yield* syncFolders(yield* foldersOfProject(project.value), input.maxAge ?? TURN_SYNC_MAX_AGE);
  });

  const syncAllProjects: RepositorySync["Service"]["syncAllProjects"] = Effect.gen(function* () {
    const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
    const seen = new Set<string>();
    const folders: Array<ProjectTrackedFolder> = [];
    for (const shell of shells) {
      for (const folder of yield* foldersOfProject(shell)) {
        if (seen.has(folder.path)) continue;
        seen.add(folder.path);
        folders.push(folder);
      }
    }
    yield* syncFolders(folders, TURN_SYNC_MAX_AGE);
  }).pipe(Effect.withSpan("RepositorySync.syncAllProjects"));

  return RepositorySync.of({
    sync,
    // A turn waits at most this long. The sync itself runs on, since stopping Git halfway
    // through a checkout would leave the repository locked.
    syncProject: Effect.fn("RepositorySync.syncProjectBounded")(function* (input) {
      const fiber = yield* Effect.forkDetach(syncProject(input));
      yield* Fiber.await(fiber).pipe(Effect.timeoutOption(TURN_SYNC_WAIT));
    }),
    syncAllProjects,
  });
});

export const layer = Layer.effect(RepositorySync, make);
