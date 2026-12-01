import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import { readChromiumLocalStorage } from "./chromiumLocalStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

/**
 * Hands the preload saved Local Storage that the renderer can no longer reach: VZN's own items
 * from before 0.5.7, saved under the old `t3code://app` origin of this profile, or else a T3 Code
 * V1 profile's. Read from disk without opening it in Chromium, even while V1 runs. The source is
 * never changed, so it stays as a backup.
 */
export class DesktopLegacyLocalStorage extends Context.Service<
  DesktopLegacyLocalStorage,
  {
    readonly load: (userDataPath: string) => Effect.Effect<void>;
    readonly take: Effect.Effect<Option.Option<Readonly<Record<string, string>>>>;
    readonly complete: Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopLegacyLocalStorage") {}

const MARKER_FILE_NAME = "v1-local-storage-imported";
const V1_PROFILE_NAMES = ["T3 Code (Alpha)", "t3code"];
/** The renderer's origin before 0.5.7; T3 Code V1 used it too. */
const LEGACY_ORIGIN = "t3code://app";
const ORIGIN_MOVED_MARKER_FILE_NAME = "t3code-origin-local-storage-moved";
const V1_NOT_IMPORTED_KEYS = new Set([
  // Identifies one running install to the server; two apps must not share it.
  "t3.backgroundActivity.clientId",
  "t3code:snap-shot-setup-resume:v1",
]);

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const items = yield* Ref.make(Option.none<Readonly<Record<string, string>>>());
  const markerPaths = yield* Ref.make<ReadonlyArray<string>>([]);

  /** Newest file mtime in a directory; appending to a log leaves the directory's own mtime alone. */
  const newestFileMtime = Effect.fn("DesktopLegacyLocalStorage.newestFileMtime")(
    function* (directory: string) {
      let newest = 0;
      for (const name of yield* fs.readDirectory(directory)) {
        const info = yield* fs.stat(path.join(directory, name)).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        const mtime = Option.match(info.value.mtime, {
          onNone: () => 0,
          onSome: (date) => date.getTime(),
        });
        newest = Math.max(newest, mtime);
      }
      return newest;
    },
    (effect, _directory) => effect.pipe(Effect.option),
  );

  const findV1LocalStorage = Effect.gen(function* () {
    let newest: { readonly directory: string; readonly mtime: number } | null = null;
    for (const name of V1_PROFILE_NAMES) {
      const directory = path.join(environment.appDataDirectory, name, "Local Storage", "leveldb");
      const mtime = yield* newestFileMtime(directory);
      if (Option.isNone(mtime)) continue;
      if (newest === null || mtime.value > newest.mtime) newest = { directory, mtime: mtime.value };
    }
    return newest?.directory ?? null;
  });

  const writeMarkers = Effect.gen(function* () {
    for (const marker of yield* Ref.get(markerPaths)) {
      yield* fs
        .writeFileString(marker, "")
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not record the Local Storage import", error),
          ),
        );
    }
  });

  const readItems = Effect.fn("DesktopLegacyLocalStorage.readItems")(function* (directory: string) {
    return yield* readChromiumLocalStorage(directory, LEGACY_ORIGIN).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.tapError((error) =>
        Effect.logWarning("Could not read old Local Storage; will retry next launch", {
          directory,
          error,
        }),
      ),
      Effect.option,
    );
  });

  const markerExists = (marker: string) => fs.exists(marker).pipe(Effect.orElseSucceed(() => true));

  const load = Effect.fn("desktop.legacyLocalStorage.load")(function* (userDataPath: string) {
    if (environment.isDevelopment) return;
    const originMarker = path.join(userDataPath, ORIGIN_MOVED_MARKER_FILE_NAME);
    const v1Marker = path.join(userDataPath, MARKER_FILE_NAME);

    if (!(yield* markerExists(originMarker))) {
      const directory = path.join(userDataPath, "Local Storage", "leveldb");
      const hasOwnStorage = Option.isSome(yield* newestFileMtime(directory));
      if (hasOwnStorage) {
        const read = yield* readItems(directory);
        // Unreadable: start without it and leave the old origin untouched for the next launch.
        if (Option.isNone(read)) return;
        if (read.value.size > 0) {
          // This profile already took any V1 import under the old origin, so V1 is done too.
          yield* Ref.set(markerPaths, [originMarker, v1Marker]);
          yield* Effect.logInfo("Local Storage from the old origin ready to move", {
            keys: read.value.size,
          });
          yield* Ref.set(items, Option.some(Object.fromEntries(read.value)));
          return;
        }
      }
      yield* fs
        .writeFileString(originMarker, "")
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not record the Local Storage origin move", error),
          ),
        );
    }

    if (yield* markerExists(v1Marker)) return;
    yield* Ref.set(markerPaths, [v1Marker]);
    const directory = yield* findV1LocalStorage;
    if (directory === null) return yield* writeMarkers;
    const read = yield* readItems(directory);
    if (Option.isNone(read)) return;
    yield* Effect.logInfo("V1 Local Storage ready to import", {
      directory,
      keys: read.value.size,
    });
    const imported = [...read.value].filter(([key]) => !V1_NOT_IMPORTED_KEYS.has(key));
    yield* Ref.set(items, Option.some(Object.fromEntries(imported)));
  });

  return DesktopLegacyLocalStorage.of({
    load,
    take: Ref.getAndSet(items, Option.none()),
    complete: writeMarkers,
  });
});

export const layer = Layer.effect(DesktopLegacyLocalStorage, make);
