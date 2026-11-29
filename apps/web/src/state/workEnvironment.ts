import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

const STORAGE_KEY = "vzn:remote-mode-environment";

function readStoredTarget(): EnvironmentId | null {
  try {
    return (localStorage.getItem(STORAGE_KEY) as EnvironmentId | null) || null;
  } catch {
    return null;
  }
}

/** The saved computer Remote mode works on, or null for this computer. Kept per device. */
export const remoteModeTargetAtom = Atom.make<EnvironmentId | null>(readStoredTarget()).pipe(
  Atom.keepAlive,
  Atom.withLabel("vzn-remote-mode-target"),
);

export function resolveWorkEnvironmentId(input: {
  readonly target: EnvironmentId | null;
  readonly primary: EnvironmentId | null;
  readonly catalogIds: Iterable<EnvironmentId>;
}): EnvironmentId | null {
  if (input.target !== null && input.target !== input.primary) {
    for (const environmentId of input.catalogIds) {
      if (environmentId === input.target) return environmentId;
    }
  }
  return input.primary;
}

/**
 * Where new chats, Spaces, agents, routines, mods and plugins live: the Remote mode computer when
 * one is chosen and still saved, else this computer. The primary stays this computer's own backend.
 */
export const workEnvironmentIdAtom = Atom.make((get) =>
  resolveWorkEnvironmentId({
    target: get(remoteModeTargetAtom),
    primary: get(primaryEnvironmentIdAtom),
    catalogIds: get(environmentCatalog.catalogValueAtom).entries.keys(),
  }),
).pipe(Atom.withLabel("vzn-work-environment-id"));

export function useWorkEnvironmentId(): EnvironmentId | null {
  return useAtomValue(workEnvironmentIdAtom);
}

export function readWorkEnvironmentId(): EnvironmentId | null {
  return appAtomRegistry.get(workEnvironmentIdAtom);
}

export function useRemoteModeTarget(): EnvironmentId | null {
  return useAtomValue(remoteModeTargetAtom);
}

export function setRemoteModeTarget(environmentId: EnvironmentId | null): void {
  try {
    if (environmentId === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, environmentId);
  } catch {
    // Storage can be refused; the choice still holds until the app restarts.
  }
  appAtomRegistry.set(remoteModeTargetAtom, environmentId);
}
