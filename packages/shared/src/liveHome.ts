/**
 * The installed apps' homes: VZN's ~/.vzn and upstream T3 Code's ~/.t3. A dev server or a local
 * test build must never use one of them, or anything inside one, as its home.
 */
const LIVE_HOME_NAMES = [".vzn", ".t3"] as const;

export interface LiveHomePathApi {
  readonly resolve: (...segments: ReadonlyArray<string>) => string;
  readonly join: (...segments: ReadonlyArray<string>) => string;
  readonly dirname: (path: string) => string;
  readonly basename: (path: string) => string;
  readonly sep: string;
}

export interface LiveHomeCheckInput {
  readonly candidate: string;
  readonly homeDirectory: string;
  readonly platform: NodeJS.Platform;
  readonly path: LiveHomePathApi;
  /** The real path of an existing file or folder, or undefined when it does not exist. */
  readonly realPath: (path: string) => string | undefined;
}

// macOS firmlinks /Users and friends into the data volume; realpath keeps either spelling.
const DARWIN_DATA_VOLUME = "/System/Volumes/Data";

/** Resolves symlinks through the deepest existing ancestor, so a not-yet-created child counts. */
function canonicalPath(input: LiveHomeCheckInput, raw: string): string {
  const { path } = input;
  let current = path.resolve(raw);
  const missing: string[] = [];
  for (;;) {
    const real = input.realPath(current);
    if (real !== undefined) {
      current = missing.length === 0 ? real : path.join(real, ...[...missing].reverse());
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      current = path.resolve(raw);
      break;
    }
    missing.push(path.basename(current));
    current = parent;
  }
  if (
    input.platform === "darwin" &&
    (current === DARWIN_DATA_VOLUME || current.startsWith(`${DARWIN_DATA_VOLUME}/`))
  ) {
    current = current.slice(DARWIN_DATA_VOLUME.length) || "/";
  }
  const caseInsensitive = input.platform === "darwin" || input.platform === "win32";
  return caseInsensitive ? current.toLowerCase() : current;
}

function isSameOrInside(candidate: string, root: string, sep: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  return candidate.startsWith(prefix);
}

/** The live home `candidate` is or sits inside (after symlinks, case and firmlinks), else undefined. */
export function isInsideLiveHome(input: LiveHomeCheckInput): string | undefined {
  const candidate = canonicalPath(input, input.candidate);
  for (const name of LIVE_HOME_NAMES) {
    const live = input.path.join(input.homeDirectory, name);
    const roots = new Set([
      canonicalPath(input, live),
      canonicalPath({ ...input, realPath: () => undefined }, live),
    ]);
    for (const root of roots) {
      if (isSameOrInside(candidate, root, input.path.sep)) return live;
    }
  }
  return undefined;
}
