import type { VznMod } from "@t3tools/contracts";
import type { ContextMenuSource } from "@t3tools/contracts";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BlocksIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { contextMenuSourceOf } from "../../../contextMenuSource";
import { readLocalApi } from "../../../localApi";
import { SidebarMenuButton, SidebarMenuItem } from "../../ui/sidebar";
import { ModIcon, NewModDialog } from "./modParts";
import { sidebarMods, useMods } from "./useMods";

function moved(ids: ReadonlyArray<string>, from: string, to: string): string[] {
  const next = ids.filter((id) => id !== from);
  next.splice(next.indexOf(to) + (ids.indexOf(from) < ids.indexOf(to) ? 1 : 0), 0, from);
  return next;
}

/** Pinned panel mods under the built-in pages; drag to reorder, right-click for options. */
export function ModsSidebarSection() {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const navigate = useNavigate();
  const { mods, setSwitches, reorder } = useMods();
  const pinned = sidebarMods(mods);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [changing, setChanging] = useState<VznMod | null>(null);
  const openMenu = async (
    mod: VznMod,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const clicked = await api.contextMenu.show(
      [
        { id: "change", label: gt("Change with Claude"), icon: "bot" },
        { id: "unpin", label: gt("Unpin from sidebar"), icon: "pin-off" },
        { id: "off", label: gt("Turn off") },
        { id: "manage", label: gt("Manage mods"), icon: "settings", separatorBefore: true },
      ],
      position,
      source,
    );
    if (clicked === "change") setChanging(mod);
    if (clicked === "unpin") void setSwitches(mod.id, { pinned: false });
    if (clicked === "off") void setSwitches(mod.id, { enabled: false });
    if (clicked === "manage") void navigate({ to: "/settings/mods" });
  };

  return (
    <>
      <SidebarMenuItem>
        <div className="flex h-6 items-center justify-between pr-1 pl-2 text-muted-foreground text-xs">
          <span>
            <T>Mods</T>
          </span>
          <button
            type="button"
            aria-label={gt("New mod")}
            onClick={() => setBuilding(true)}
            className="inline-flex size-5 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
          >
            <PlusIcon className="size-3.5" />
          </button>
        </div>
      </SidebarMenuItem>
      {pinned.length === 0 ? (
        <SidebarMenuItem>
          <SidebarMenuButton size="sm" onClick={() => setBuilding(true)}>
            <BlocksIcon />
            <span className="flex-1 text-muted-foreground">{gt("Build a mod")}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      {pinned.map((mod) => {
        const to = `/mods/${mod.id}`;
        return (
          <SidebarMenuItem
            key={mod.id}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              setDragging(mod.id);
            }}
            onDragOver={(event) => {
              if (dragging === null || dragging === mod.id) return;
              event.preventDefault();
              setOver(mod.id);
            }}
            onDragLeave={() => setOver((current) => (current === mod.id ? null : current))}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging && dragging !== mod.id) {
                void reorder(
                  moved(
                    pinned.map((item) => item.id),
                    dragging,
                    mod.id,
                  ),
                );
              }
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              void openMenu(
                mod,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
          >
            <div
              className={cn(
                "rounded-md",
                dragging === mod.id && "opacity-50",
                over === mod.id && "ring-1 ring-primary/60",
              )}
            >
              <SidebarMenuButton
                size="sm"
                isActive={pathname === to}
                render={<Link to="/mods/$modId" params={{ modId: mod.id }} />}
              >
                <ModIcon mod={mod} />
                <span className="flex-1 truncate">{mod.name}</span>
              </SidebarMenuButton>
            </div>
          </SidebarMenuItem>
        );
      })}
      {building ? <NewModDialog onClose={() => setBuilding(false)} /> : null}
      {changing ? <NewModDialog existing={changing} onClose={() => setChanging(null)} /> : null}
    </>
  );
}
