/**
 * VZN saved client state under T3 Code's key names until 0.5.7. These map each old key to its
 * VZN name; any other key is returned as is.
 */
const LEGACY_KEY_PREFIXES: ReadonlyArray<readonly [legacy: string, current: string]> = [
  ["t3code:", "vzn:"],
  ["t3code.", "vzn."],
  ["t3.issues.", "vzn.issues."],
  ["t3.pullRequests.", "vzn.pullRequests."],
  ["t3.backgroundActivity.", "vzn.backgroundActivity."],
];

export function currentStorageKey(key: string): string {
  for (const [legacy, current] of LEGACY_KEY_PREFIXES) {
    if (key.startsWith(legacy)) return `${current}${key.slice(legacy.length)}`;
  }
  return key;
}

interface KeyedStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Moves every old-named key to its VZN name. A value already saved under the new name wins. The
 * old key is removed only once the new key holds a value, so a full quota leaves it for the next
 * launch instead of losing it. Must run before anything reads storage.
 */
export function moveLegacyStorageKeys(storage: KeyedStorage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null && currentStorageKey(key) !== key) keys.push(key);
  }
  for (const key of keys) {
    const value = storage.getItem(key);
    if (value === null) continue;
    const target = currentStorageKey(key);
    try {
      if (storage.getItem(target) === null) storage.setItem(target, value);
      if (storage.getItem(target) !== null) storage.removeItem(key);
    } catch {
      // Quota: keep the old key and try again next launch.
    }
  }
}
