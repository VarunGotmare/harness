/** Passed by the Windows login item so a login launch starts in the tray, without a window. */
export const LOGIN_HIDDEN_ARG = "--vzn-login-hidden";

export interface LoginItemTarget {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly isDevelopment: boolean;
  readonly execPath: string;
}

export interface LoginItemSettingsInput {
  readonly openAtLogin: boolean;
  readonly path?: string;
  readonly args?: ReadonlyArray<string>;
}

/** What getLoginItemSettings needs to find the same entry setLoginItemSettings wrote. */
export interface LoginItemQuery {
  readonly path?: string;
  readonly args?: ReadonlyArray<string>;
}

/**
 * The one place that decides whether this build may touch the OS login items at all. A
 * development or unpackaged build must never add itself, and Linux has no Electron login item.
 *
 * TODO(#29): once PR #29 lands `environment.isTestBuild`, add it to LoginItemTarget and return
 * false here for test builds too, then un-skip the matching test in LoginItem.test.ts.
 */
export function shouldManageLoginItem(target: LoginItemTarget): boolean {
  if (!target.isPackaged || target.isDevelopment) return false;
  return target.platform === "darwin" || target.platform === "win32";
}

/** The login item to register, or null when this build may not manage one. */
export function loginItemSettingsFor(
  target: LoginItemTarget,
  openAtLogin: boolean,
): LoginItemSettingsInput | null {
  if (!shouldManageLoginItem(target)) return null;
  // macOS reports a login launch itself (wasOpenedAtLogin); Windows is told by an argument.
  if (target.platform === "win32") {
    return { openAtLogin, path: target.execPath, args: [LOGIN_HIDDEN_ARG] };
  }
  return { openAtLogin };
}

/** How to ask the OS whether the login item exists, or null when this build has none. */
export function loginItemQueryFor(target: LoginItemTarget): LoginItemQuery | null {
  if (!shouldManageLoginItem(target)) return null;
  if (target.platform === "win32") return { path: target.execPath, args: [LOGIN_HIDDEN_ARG] };
  return {};
}

export function openAtLoginSupported(target: LoginItemTarget): boolean {
  return shouldManageLoginItem(target);
}

/**
 * The state "Open at login" shows: what the OS says, never the stored preference, so removing
 * VZN in System Settings → Login Items (or Task Manager → Startup) sticks.
 */
export function openAtLoginShown(target: LoginItemTarget, osOpenAtLogin: boolean | null): boolean {
  return shouldManageLoginItem(target) && osOpenAtLogin === true;
}

/** Whether this launch came from the login item, so it should start with no window. */
export function launchedFromLoginItem(input: {
  readonly target: LoginItemTarget;
  readonly argv: ReadonlyArray<string>;
  readonly wasOpenedAtLogin: boolean;
}): boolean {
  if (!shouldManageLoginItem(input.target)) return false;
  if (input.target.platform === "win32") return input.argv.includes(LOGIN_HIDDEN_ARG);
  return input.wasOpenedAtLogin;
}

/**
 * Whether the OS will open VZN at login. Windows also reports a login item the user disabled in
 * Task Manager → Startup through executableWillLaunchAtLogin, which wins when present.
 */
export function osReportsOpenAtLogin(
  platform: NodeJS.Platform,
  item: { readonly openAtLogin: boolean; readonly executableWillLaunchAtLogin?: boolean },
): boolean {
  if (platform === "win32" && typeof item.executableWillLaunchAtLogin === "boolean") {
    return item.executableWillLaunchAtLogin;
  }
  return item.openAtLogin;
}
