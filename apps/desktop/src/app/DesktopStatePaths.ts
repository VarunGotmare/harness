import * as Option from "effect/Option";

import { isInsideLiveHome, type LiveHomePathApi } from "@t3tools/shared/liveHome";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(t3Home: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(t3Home)) {
    return Option.none();
  }
  const trimmed = t3Home.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
  readonly isDevelopment?: boolean;
  readonly isTestBuild?: boolean;
}): string {
  // Only a packaged release defaults to the installed app's ~/.vzn.
  const defaultName =
    input.isTestBuild === true ? ".vzn-test" : input.isDevelopment === true ? ".vzn-dev" : ".vzn";
  return Option.getOrElse(normalizeConfiguredBaseDir(input.t3Home), () =>
    input.joinPath(input.homeDirectory, defaultName),
  );
}

/**
 * A dev or test build must not run on the installed app's data: refuses a T3CODE_HOME that is,
 * or is inside, ~/.vzn or ~/.t3 (after symlinks, case and the macOS data volume).
 */
export function findUnsafeDesktopHome(input: {
  readonly baseDir: string;
  readonly homeDirectory: string;
  readonly platform: NodeJS.Platform;
  readonly path: LiveHomePathApi;
  readonly realPath: (path: string) => string | undefined;
  readonly isDevelopment: boolean;
  readonly isTestBuild: boolean;
}): string | undefined {
  if (!input.isDevelopment && !input.isTestBuild) return undefined;
  return isInsideLiveHome({
    candidate: input.baseDir,
    homeDirectory: input.homeDirectory,
    platform: input.platform,
    path: input.path,
    realPath: input.realPath,
  });
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.t3Home));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
