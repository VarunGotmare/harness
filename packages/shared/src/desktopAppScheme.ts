/**
 * Internal URL schemes of the desktop app. The renderer loads from `<scheme>://app`, and the
 * release and dev builds also register their scheme with the OS for app links and sign-in.
 *
 * A local test build ("VZN Test") gets its own scheme so it never registers, opens or answers
 * `t3code://`, which belongs to the installed VZN.
 */
export const DESKTOP_RELEASE_SCHEME = "t3code";
export const DESKTOP_DEVELOPMENT_SCHEME = "t3code-dev";
export const DESKTOP_TEST_SCHEME = "vzn-test";

export const DESKTOP_APP_SCHEMES = [
  DESKTOP_RELEASE_SCHEME,
  DESKTOP_DEVELOPMENT_SCHEME,
  DESKTOP_TEST_SCHEME,
] as const;

export type DesktopAppScheme = (typeof DESKTOP_APP_SCHEMES)[number];

export interface DesktopBuildFlavor {
  readonly isDevelopment: boolean;
  readonly isTestBuild?: boolean;
}

export function resolveDesktopAppScheme(flavor: DesktopBuildFlavor): DesktopAppScheme {
  if (flavor.isDevelopment) return DESKTOP_DEVELOPMENT_SCHEME;
  return flavor.isTestBuild === true ? DESKTOP_TEST_SCHEME : DESKTOP_RELEASE_SCHEME;
}

export function isDesktopAppScheme(value: string): value is DesktopAppScheme {
  return (DESKTOP_APP_SCHEMES as ReadonlyArray<string>).includes(value);
}
