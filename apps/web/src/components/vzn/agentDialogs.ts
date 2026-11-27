import { useSyncExternalStore } from "react";

import type { VznAgent } from "./agents";

/** Assign and Edit open from the sidebar, the right panel and profile cards, so one host owns them. */
export type AgentDialog =
  | { readonly kind: "assign"; readonly agent: VznAgent | null }
  | { readonly kind: "edit"; readonly agent: VznAgent | null };

let current: AgentDialog | null = null;
const listeners = new Set<() => void>();

export function openAgentDialog(dialog: AgentDialog | null) {
  current = dialog;
  for (const listener of listeners) listener();
}

export function useAgentDialog(): AgentDialog | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
