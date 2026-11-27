import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, VznMod } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useContext, useEffect } from "react";

import { vznModsList, vznModsRemove, vznModsUpdate } from "../../../state/claudeAgents";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useAtomCommand } from "../../../state/use-atom-command";

const noMods = Atom.make(AsyncResult.initial(true));
const listAtom = (environmentId: EnvironmentId | null) =>
  environmentId === null ? noMods : vznModsList({ environmentId, input: {} });

export type ModSwitches = { enabled?: boolean; pinned?: boolean; order?: number };

/** The mods on the primary environment's host, and the switches the user changes from VZN. */
export function useMods() {
  const environmentId = usePrimaryEnvironmentId();
  const registry = useContext(RegistryContext);
  const atom = listAtom(environmentId);
  const result = useAtomValue(atom);
  const list = AsyncResult.getOrElse(result, () => null);
  const update = useAtomCommand(vznModsUpdate);
  const remove = useAtomCommand(vznModsRemove);
  const refresh = () => registry.refresh(atom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- agents write mods to disk, so the list is re-read when the window regains focus and every 15 seconds
  useEffect(() => {
    const reload = () => registry.refresh(atom);
    const timer = window.setInterval(reload, 15_000);
    window.addEventListener("focus", reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", reload);
    };
  }, [registry, atom]);
  const mods: ReadonlyArray<VznMod> = list?.mods ?? [];

  return {
    mods,
    directory: list?.directory ?? null,
    loading: list === null && result._tag !== "Failure",
    refresh,
    setSwitches: async (id: string, switches: ModSwitches) => {
      if (environmentId === null) return;
      await update({ environmentId, input: { id, ...switches } });
      refresh();
    },
    /** Rewrites every listed mod's order so the sidebar keeps the order the user dragged. */
    reorder: async (ids: ReadonlyArray<string>) => {
      if (environmentId === null) return;
      await Promise.all(
        ids.map((id, order) => update({ environmentId, input: { id, order } })),
      );
      refresh();
    },
    removeMod: async (id: string) => {
      if (environmentId === null) return;
      await remove({ environmentId, input: { id } });
      refresh();
    },
  };
}

export const sidebarMods = (mods: ReadonlyArray<VznMod>) =>
  mods.filter((mod) => mod.kind === "panel" && mod.enabled && mod.pinned);
