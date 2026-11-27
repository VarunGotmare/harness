import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  EyeOffIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  SettingsIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../../confirmDialog";
import { isElectron } from "../../../env";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { SidebarInset } from "../../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../WorkspacePageHeader";
import { clearModStorage } from "./modDocument";
import { ModFrame } from "./ModFrame";
import { modIcon, NewModDialog } from "./modParts";
import { useMods } from "./useMods";

/** A panel mod opened from the sidebar, full size, with its switches in the header. */
export function ModPage({ modId }: { readonly modId: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { mods, loading, setSwitches, removeMod } = useMods();
  const [changing, setChanging] = useState(false);
  const mod = mods.find((candidate) => candidate.id === modId);
  const Icon = mod ? modIcon(mod) : null;

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel={mod?.name ?? gt("Mod")} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="flex items-center gap-2 truncate">
              {Icon ? <Icon className="size-4 text-muted-foreground" /> : null}
              {mod?.name ?? gt("Mod")}
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {mod ? (
          <div className="flex items-center gap-1">
            <Button size="xs" variant="outline" onClick={() => setChanging(true)}>
              <SparklesIcon />
              <T>Change with Claude</T>
            </Button>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("More for {name}", { name: mod.name })}
                  />
                }
              >
                <MoreHorizontalIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => void setSwitches(mod.id, { pinned: !mod.pinned })}>
                  {mod.pinned ? <PinOffIcon /> : <PinIcon />}
                  {mod.pinned ? gt("Unpin from sidebar") : gt("Pin to sidebar")}
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    void setSwitches(mod.id, { enabled: false });
                    void navigate({ to: "/settings/mods" });
                  }}
                >
                  <EyeOffIcon />
                  <T>Turn off</T>
                </MenuItem>
                <MenuItem render={<Link to="/settings/mods" />}>
                  <SettingsIcon />
                  <T>All mods</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={async () => {
                    const message = gt("Remove {name}? Its folder is deleted from your computer.", {
                      name: mod.name,
                    });
                    const confirmed =
                      (await requestConfirmDialog(message, { variant: "destructive" })) ??
                      window.confirm(message);
                    if (!confirmed) return;
                    await removeMod(mod.id);
                    clearModStorage(mod.id);
                    void navigate({ to: "/" });
                  }}
                >
                  <Trash2Icon />
                  <T>Remove</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        ) : null}
      </WorkspacePageHeader>
      {mod && mod.kind === "panel" && mod.enabled ? (
        <ModFrame mod={mod} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground text-sm">
          {loading
            ? null
            : mod
              ? gt("{name} is turned off. Turn it on in Settings → Mods.", { name: mod.name })
              : gt("This mod isn't on this computer any more.")}
        </div>
      )}
      {changing && mod ? <NewModDialog existing={mod} onClose={() => setChanging(false)} /> : null}
    </SidebarInset>
  );
}
