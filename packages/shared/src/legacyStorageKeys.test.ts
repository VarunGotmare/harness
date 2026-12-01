import { describe, expect, it } from "vite-plus/test";

import { currentStorageKey, moveLegacyStorageKeys } from "./legacyStorageKeys.ts";

const memoryStorage = (initial: Record<string, string>, quota = Infinity) => {
  const items = new Map(Object.entries(initial));
  return {
    items,
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!items.has(key) && items.size >= quota) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key),
  };
};

describe("currentStorageKey", () => {
  it("maps T3 Code key names to VZN names and leaves others alone", () => {
    expect(currentStorageKey("t3code:theme")).toBe("vzn:theme");
    expect(currentStorageKey("t3code.fileExplorerOpen")).toBe("vzn.fileExplorerOpen");
    expect(currentStorageKey("t3.pullRequests.savedViews")).toBe("vzn.pullRequests.savedViews");
    expect(currentStorageKey("t3.backgroundActivity.clientId")).toBe(
      "vzn.backgroundActivity.clientId",
    );
    expect(currentStorageKey("vzn:prefs")).toBe("vzn:prefs");
    expect(currentStorageKey("t3.json")).toBe("t3.json");
  });
});

describe("moveLegacyStorageKeys", () => {
  it("moves old keys to their VZN names", () => {
    const storage = memoryStorage({ "t3code:theme": "dark", "t3code.renderMarkdown": "true" });
    moveLegacyStorageKeys(storage);
    expect(Object.fromEntries(storage.items)).toEqual({
      "vzn:theme": "dark",
      "vzn.renderMarkdown": "true",
    });
  });

  it("keeps a value already saved under the new name", () => {
    const storage = memoryStorage({ "t3code:theme": "dark", "vzn:theme": "light" });
    moveLegacyStorageKeys(storage);
    expect(Object.fromEntries(storage.items)).toEqual({ "vzn:theme": "light" });
  });

  it("keeps the old key when the new one does not fit, and finishes on a later run", () => {
    const storage = memoryStorage({ "t3code:a": "1", "t3code:b": "2" }, 2);
    moveLegacyStorageKeys(storage);
    expect(storage.getItem("t3code:a")).toBe("1");
    expect(storage.getItem("t3code:b")).toBe("2");
    storage.items.delete("t3code:b");
    moveLegacyStorageKeys(storage);
    expect(Object.fromEntries(storage.items)).toEqual({ "vzn:a": "1" });
  });
});
