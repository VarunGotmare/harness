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

/**
 * The login item to register, or null when none may be: a development or unpackaged build must
 * never add itself to the user's login items, and Linux has no Electron login item.
 */
export function loginItemSettingsFor(
  target: LoginItemTarget,
  openAtLogin: boolean,
): LoginItemSettingsInput | null {
  if (!target.isPackaged || target.isDevelopment) return null;
  // macOS reports a login launch itself (wasOpenedAtLogin); Windows is told by an argument.
  if (target.platform === "darwin") return { openAtLogin };
  if (target.platform === "win32") {
    return { openAtLogin, path: target.execPath, args: [LOGIN_HIDDEN_ARG] };
  }
  return null;
}

export function openAtLoginSupported(target: LoginItemTarget): boolean {
  return loginItemSettingsFor(target, true) !== null;
}

/** Whether this launch came from the login item, so it should start with no window. */
export function launchedFromLoginItem(input: {
  readonly target: LoginItemTarget;
  readonly argv: ReadonlyArray<string>;
  readonly wasOpenedAtLogin: boolean;
}): boolean {
  if (!openAtLoginSupported(input.target)) return false;
  if (input.target.platform === "win32") return input.argv.includes(LOGIN_HIDDEN_ARG);
  return input.wasOpenedAtLogin;
}
