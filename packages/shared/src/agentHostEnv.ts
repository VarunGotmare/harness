import { stripAppImageRuntimeEnv } from "./appImageRuntimeEnv.ts";

// The server's own settings. An agent or terminal that inherits them acts on this install: a
// `pnpm dev` started there reads its home, ports and update feed, and an Electron app it opens
// (VZN itself, VS Code) runs as Node and exits.
const APP_ENV_PREFIXES = ["T3CODE_", "T3_", "VZN_", "VITE_", "ELECTRON_"] as const;

// Package-install settings users export themselves, which agents need when they install Electron.
const KEPT_ENV_KEYS = new Set([
  "ELECTRON_MIRROR",
  "ELECTRON_CUSTOM_DIR",
  "ELECTRON_CACHE",
  "ELECTRON_SKIP_BINARY_DOWNLOAD",
  "ELECTRON_GET_USE_PROXY",
  "ELECTRON_BUILDER_CACHE",
]);

export function isAppRuntimeEnvKey(key: string): boolean {
  const normalizedKey = key.toUpperCase();
  if (KEPT_ENV_KEYS.has(normalizedKey)) return false;
  return APP_ENV_PREFIXES.some((prefix) => normalizedKey.startsWith(prefix));
}

/**
 * The server's environment as agents and terminals should inherit it. Variables VZN sets for a
 * child on purpose (thread id, MCP endpoint, worktree paths) go on after this, never before.
 */
export function stripAppRuntimeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scrubbed: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!isAppRuntimeEnvKey(key)) scrubbed[key] = value;
  }
  return stripAppImageRuntimeEnv(scrubbed);
}
