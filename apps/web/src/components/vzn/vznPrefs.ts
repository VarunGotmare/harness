import { useSyncExternalStore } from "react";

import type { PermissionModeId } from "./agents";

export interface VznPrefs {
  /** Reduced keeps state colours and expressions but stops idle motion. */
  readonly motion: "full" | "reduced";
  /** What a new agent starts with; each agent can still set its own. */
  readonly defaultModel: "opus" | "sonnet" | "haiku";
  readonly defaultPermission: PermissionModeId;
  /** Your usage, limits and streak under the composer of a new chat. */
  readonly newChatStats: boolean;
}

const KEY = "vzn:prefs";
const DEFAULTS: VznPrefs = {
  motion: "full",
  defaultModel: "sonnet",
  defaultPermission: "default",
  newChatStats: true,
};

function read(): VznPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<VznPrefs>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let current: VznPrefs | null = null;
const listeners = new Set<() => void>();

export function getVznPrefs(): VznPrefs {
  current ??= read();
  return current;
}

export function setVznPrefs(patch: Partial<VznPrefs>) {
  current = { ...getVznPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private windows can refuse storage; the choice still holds for this session.
  }
  document.documentElement.dataset.vznMotion = current.motion;
  for (const listener of listeners) listener();
}

export function useVznPrefs(): VznPrefs {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getVznPrefs);
}

if (typeof document !== "undefined")
  document.documentElement.dataset.vznMotion = getVznPrefs().motion;
