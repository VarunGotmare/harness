import { useSyncExternalStore } from "react";

/** What the user did with a memory card: the line they saved (maybe edited), or dismissed it. */
export type MemorySuggestionChoice = { readonly saved: string } | { readonly dismissed: true };

const KEY = "vzn:memory-suggestions";
// Cards older than this many choices have scrolled far out of every chat.
const MAX_CHOICES = 500;

function read(): Record<string, MemorySuggestionChoice> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, MemorySuggestionChoice>) : {};
  } catch {
    return {};
  }
}

let current: Record<string, MemorySuggestionChoice> | null = null;
const listeners = new Set<() => void>();

const all = () => (current ??= read());

export function setMemorySuggestionChoice(id: string, choice: MemorySuggestionChoice | null) {
  const next = { ...all() };
  delete next[id];
  if (choice !== null) next[id] = choice;
  const ids = Object.keys(next);
  for (const stale of ids.slice(0, Math.max(0, ids.length - MAX_CHOICES))) delete next[stale];
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private windows can refuse storage; the choice still holds for this session.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useMemorySuggestionChoice(id: string): MemorySuggestionChoice | null {
  return useSyncExternalStore(subscribe, () => all()[id] ?? null);
}
