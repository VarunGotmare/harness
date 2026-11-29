import type { ProjectIconOverride } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowUpDownIcon,
  CheckIcon,
  FolderIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { lazy, Suspense, useState, type DragEvent } from "react";

import { isElectron } from "../../env";
import { readLocalApi } from "../../localApi";
import { deriveProjectIdentity } from "../../projectIdentity";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { cn } from "../../lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { useCreateSpace, useSpaceActions, useSpaceEntries, type SpaceDraft } from "./SpaceParts";
import { sortSpaceEntries, type SpaceEntry, type SpaceSort } from "./spaces";
import { pendingSpacePrompts } from "./spacePrompt";

const ProjectIconPickerDialog = lazy(() =>
  import("../settings/ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

const DEFAULT_SPACE_ICON = "layers";

/** A Space's icon tile, tinted like its icon. */
function SpaceIconTile({
  project,
  className,
  iconClassName,
}: {
  readonly project: SpaceEntry["project"] & Parameters<typeof ProjectFavicon>[0]["project"];
  readonly className?: string;
  readonly iconClassName?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted/70",
        className,
      )}
    >
      <ProjectFavicon project={project} className={cn("size-5", iconClassName)} />
    </span>
  );
}

type Entry = ReturnType<typeof useSpaceEntries>[number];

function SpaceCard({
  space,
  onSettings,
}: {
  readonly space: Entry;
  readonly onSettings: () => void;
}) {
  const gt = useGT();
  const actions = useSpaceActions();
  return (
    <div
      className={cn(
        "group/card relative flex items-center gap-3.5 rounded-xl bg-card px-4 py-3.5 transition-colors hover:bg-muted/60",
        space.archived && "opacity-55",
      )}
    >
      <button
        type="button"
        aria-label={gt("Open {name}", { name: space.project.title })}
        className="absolute inset-0 rounded-xl"
        onClick={() => actions.open(space)}
      />
      <SpaceIconTile project={space.project} />
      <span className="pointer-events-none grid min-w-0 flex-1">
        <span className="truncate font-medium text-sm">{space.project.title}</span>
        <span className="truncate text-muted-foreground text-xs">
          {formatRelativeTimeLabel(space.lastActivity)}
          {space.archived ? ` · ${gt("Archived")}` : null}
        </span>
      </span>
      {space.needsYou > 0 ? (
        <span className="pointer-events-none shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-warning text-xs">
          {gt("{count} need you", { count: space.needsYou })}
        </span>
      ) : space.working > 0 ? (
        <span className="pointer-events-none shrink-0 rounded-full bg-info/15 px-2 py-0.5 text-info text-xs">
          {gt("{count} working", { count: space.working })}
        </span>
      ) : null}
      <Menu>
        <span className="relative opacity-0 group-hover/card:opacity-100 has-data-[popup-open]:opacity-100">
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("More for {name}", { name: space.project.title })}
              />
            }
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
        </span>
        <MenuPopup align="end">
          {space.archived ? null : (
            <MenuItem onClick={() => void actions.setPinned(space, !space.pinned)}>
              {space.pinned ? <PinOffIcon /> : <PinIcon />}
              {space.pinned ? gt("Unpin") : gt("Pin")}
            </MenuItem>
          )}
          <MenuItem onClick={onSettings}>
            <SettingsIcon />
            <T>Settings</T>
          </MenuItem>
          {space.ownFolder || !space.archived ? (
            <MenuItem onClick={() => void actions.setArchived(space, !space.archived)}>
              {space.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
              {space.archived ? gt("Restore") : gt("Archive")}
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={() => void actions.remove(space)}>
            <Trash2Icon />
            <T>Delete</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function SpaceGrid({
  title,
  spaces,
  onSettings,
}: {
  readonly title: string;
  readonly spaces: ReadonlyArray<Entry>;
  readonly onSettings: (space: Entry) => void;
}) {
  if (spaces.length === 0) return null;
  return (
    <section className="grid gap-3">
      <h2 className="text-muted-foreground text-sm">{title}</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-3">
        {spaces.map((space) => (
          <SpaceCard
            key={`${space.project.environmentId}:${space.project.id}`}
            space={space}
            onSettings={() => onSettings(space)}
          />
        ))}
      </div>
    </section>
  );
}

/** Every Space as a card, pinned first, like a home for your long-running work. */
export function VznSpacesPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const entries = useSpaceEntries();
  const startNew = useSearch({ from: "/_chat/agent-projects" }).new === true;
  const [creating, setCreating] = useState(startNew);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SpaceSort>("activity");
  const [settingsFor, setSettingsFor] = useState<Entry | null>(null);
  const needle = query.trim().toLowerCase();
  const shown = sortSpaceEntries(
    entries.filter((space) => space.project.title.toLowerCase().includes(needle)),
    sort,
  );
  const pinned = shown.filter((space) => space.pinned && !space.archived);
  const others = [
    ...shown.filter((space) => !space.pinned && !space.archived),
    ...shown.filter((space) => space.archived),
  ];
  const closeNew = () => {
    setCreating(false);
    if (startNew) void navigate({ to: "/agent-projects", search: {}, replace: true });
  };
  const sortLabels: Record<SpaceSort, string> = {
    activity: gt("Recent activity"),
    name: gt("Name"),
    created: gt("Date created"),
  };
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto grid w-full max-w-5xl gap-8 px-6 pt-6 pb-16 sm:px-10">
          <header className="flex flex-wrap items-center gap-2">
            <h1 className="flex-1 font-semibold text-3xl tracking-tight">
              <T>Spaces</T>
            </h1>
            {searching ? (
              <Input
                autoFocus
                size="sm"
                className="w-56"
                type="search"
                placeholder={gt("Search spaces")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onBlur={() => {
                  if (query === "") setSearching(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("");
                    setSearching(false);
                  }
                }}
              />
            ) : (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt("Search spaces")}
                onClick={() => setSearching(true)}
              >
                <SearchIcon />
              </Button>
            )}
            <Menu>
              <MenuTrigger
                render={<Button size="icon-sm" variant="ghost" aria-label={gt("Sort spaces")} />}
              >
                <ArrowUpDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {(Object.keys(sortLabels) as SpaceSort[]).map((key) => (
                  <MenuItem key={key} onClick={() => setSort(key)}>
                    <CheckIcon className={key === sort ? undefined : "invisible"} />
                    {sortLabels[key]}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
            <Button size="sm" onClick={() => setCreating(true)}>
              <T>New space</T>
            </Button>
          </header>
          {entries.length === 0 ? (
            <div className="grid justify-items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
              <p className="font-medium">
                <T>No spaces yet</T>
              </p>
              <p className="max-w-sm text-muted-foreground text-sm">
                <T>
                  A space keeps a goal, its instructions and memory, and every thread working on it
                  in one place. Add folders and repos whenever you need them.
                </T>
              </p>
              <Button size="sm" onClick={() => setCreating(true)}>
                <PlusIcon />
                <T>New space</T>
              </Button>
            </div>
          ) : shown.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              <T>No spaces match.</T>
            </p>
          ) : (
            <>
              <SpaceGrid title={gt("Pinned")} spaces={pinned} onSettings={setSettingsFor} />
              <SpaceGrid
                title={pinned.length > 0 ? gt("Other spaces") : gt("All spaces")}
                spaces={others}
                onSettings={setSettingsFor}
              />
            </>
          )}
        </div>
      </div>
      {creating ? <NewSpaceDialog onClose={closeNew} /> : null}
      {settingsFor ? (
        <ProjectSettingsDialog
          environmentId={settingsFor.project.environmentId}
          projectId={settingsFor.project.id}
          onClose={() => setSettingsFor(null)}
        />
      ) : null}
    </SidebarInset>
  );
}

function folderName(path: string) {
  return (
    path
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .at(-1) || path
  );
}

/** Name and icon are all a Space needs; a goal and folders are optional and can come later. */
function NewSpaceDialog({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const actions = useSpaceActions();
  const { ready, createSpace } = useCreateSpace();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [icon, setIcon] = useState<ProjectIconOverride | null>(null);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [folders, setFolders] = useState<SpaceDraft["folders"]>([]);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const shownIcon: ProjectIconOverride = icon ?? {
    kind: "lucide",
    name: DEFAULT_SPACE_ICON,
    color: deriveProjectIdentity(name.trim() || "space").color,
  };
  const addFolders = (paths: ReadonlyArray<string>) =>
    setFolders((current) => [
      ...current,
      ...paths
        .filter((path) => !current.some((folder) => folder.path === path))
        .map((path) => ({ path, name: folderName(path) })),
    ]);
  const pickFolder = async () => {
    const path = await readLocalApi()
      ?.dialogs.pickFolder()
      .catch(() => null);
    if (path) addFolders([path]);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const bridge = window.desktopBridge;
    const paths = [...event.dataTransfer.files].flatMap((file) => {
      const path = bridge?.getPathForFile?.(file);
      return path ? [path] : [];
    });
    if (paths.length === 0) {
      toastManager.add({
        type: "info",
        title: gt("Dropping folders needs the desktop app"),
        description: gt("Use the + button to choose a folder."),
      });
      return;
    }
    addFolders(paths);
  };
  const create = async () => {
    if (name.trim() === "" || saving) return;
    setSaving(true);
    const created = await createSpace({ name, icon: shownIcon, folders });
    setSaving(false);
    if (!created) {
      toastManager.add({ type: "error", title: gt("Could not create the space") });
      return;
    }
    if (goal.trim() !== "") pendingSpacePrompts.set(created.projectId, goal.trim());
    onClose();
    actions.open({
      project: { environmentId: created.environmentId, id: created.projectId },
      orchestrator: null,
    });
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl" showCloseButton>
        <DialogHeader>
          <DialogTitle>
            <T>New space</T>
          </DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-5 px-6 pb-2"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label className="grid gap-2">
            <span className="font-medium text-sm">
              <T>Name</T>
            </span>
            <span className="flex items-center gap-2 rounded-lg border bg-input/30 p-1.5 focus-within:border-ring">
              <button
                type="button"
                aria-label={gt("Choose an icon")}
                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted hover:bg-accent"
                onClick={() => setPickingIcon(true)}
              >
                <ProjectFavicon
                  project={{
                    environmentId: "" as never,
                    workspaceRoot: "",
                    title: name,
                    faviconPath: null,
                    projectIcon: shownIcon,
                  }}
                  className="size-4"
                />
              </button>
              <input
                autoFocus
                className="min-w-0 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
                placeholder={gt("Launch week")}
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </span>
          </label>
          <label className="grid gap-2">
            <span className="font-medium text-sm">
              <T>What do you want to work on?</T>{" "}
              <span className="font-normal text-muted-foreground">
                <T>(optional)</T>
              </span>
            </span>
            <Textarea
              rows={3}
              placeholder={gt("Ship the new onboarding flow and get the landing page live")}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
            />
          </label>
          <div className="grid gap-3 rounded-xl border p-4">
            <div className="flex items-center">
              <span className="flex-1 font-medium text-sm">
                <T>Context</T>{" "}
                <span className="font-normal text-muted-foreground">
                  <T>(optional)</T>
                </span>
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Add a folder or repo")}
                onClick={() => void pickFolder()}
              >
                <PlusIcon />
              </Button>
            </div>
            {folders.length > 0 ? (
              <ul className="grid gap-1">
                {folders.map((folder) => (
                  <li
                    key={folder.path}
                    className="flex items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-sm"
                  >
                    <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{folder.name}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
                      {folder.path}
                    </span>
                    <button
                      type="button"
                      aria-label={gt("Remove {name}", { name: folder.name })}
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setFolders((current) => current.filter((item) => item.path !== folder.path))
                      }
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div
              className={cn(
                "grid place-items-center rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground text-sm transition-colors",
                dragging && "border-ring bg-muted/40 text-foreground",
              )}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <button
                type="button"
                className="hover:text-foreground"
                onClick={() => void pickFolder()}
              >
                <T>Drop in folders or repos, or add them manually</T>
              </button>
            </div>
          </div>
        </form>
        <DialogFooter variant="bare">
          <Button variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={name.trim() === "" || saving || !ready} onClick={() => void create()}>
            <T>Create space</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
      {pickingIcon ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={shownIcon}
            projectName={name || gt("Space")}
            open
            onOpenChange={setPickingIcon}
            onSelect={setIcon}
          />
        </Suspense>
      ) : null}
    </Dialog>
  );
}
