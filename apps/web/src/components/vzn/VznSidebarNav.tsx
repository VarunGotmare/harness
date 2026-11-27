import type { ContextMenuItem, ContextMenuSource, VznMod } from "@t3tools/contracts";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  ActivityIcon,
  BlocksIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  ListChecksIcon,
  PlusIcon,
  RepeatIcon,
  SquarePenIcon,
  UsersIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { cn, randomUUID } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { taskState } from "./agents";
import { ModIcon, NewModDialog } from "./mods/modParts";
import { sidebarMods, useMods } from "./mods/useMods";
import {
  addSection,
  hideItem,
  isModItem,
  MAIN_SECTION,
  modItem,
  MODS_SECTION,
  moveItem,
  moveSection,
  removeSection,
  resolveSidebarLayout,
  showItem,
  updateSection,
  type DropTarget,
  type SidebarLayout,
  type SidebarSection,
} from "./sidebarLayout";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { setVznPrefs, useVznPrefs } from "./vznPrefs";

interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly badge?: ReactNode;
  readonly active: boolean;
  readonly link?: ReactElement;
  readonly onClick?: (event: MouseEvent) => void;
  readonly mod?: VznMod;
}

type Drag = { readonly kind: "item" | "section"; readonly id: string } | null;

const PAGES: ReadonlyArray<{ to: string; icon: LucideIcon }> = [
  { to: "/agents", icon: UsersIcon },
  { to: "/agent-projects", icon: FolderIcon },
  { to: "/tasks", icon: ListChecksIcon },
  { to: "/routines", icon: RepeatIcon },
  { to: "/workflows", icon: WorkflowIcon },
  { to: "/files", icon: FileIcon },
  { to: "/activity", icon: ActivityIcon },
];

/**
 * The top of the sidebar: New chat, the built-in pages and pinned mods, in sections the user
 * makes. Everything drags; right-click an item or a section header for its options.
 */
export function VznSidebarNav({
  onNewChat,
  newChatShortcutLabel,
}: {
  readonly onNewChat: (event?: MouseEvent) => void;
  readonly newChatShortcutLabel?: string | null | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { threads } = useAgentWorkspace();
  const { mods, setSwitches } = useMods();
  const prefs = useVznPrefs();
  const [drag, setDrag] = useState<Drag>(null);
  const [drop, setDrop] = useState<DropTarget | { sectionBefore: string | null } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [changing, setChanging] = useState<VznMod | null>(null);

  const needsYou = threads.filter(
    (thread) => thread.archivedAt === null && taskState(thread) === "needs-you",
  ).length;
  const pageLabels: Record<string, string> = {
    "/agents": gt("Agents"),
    "/agent-projects": gt("Projects"),
    "/tasks": gt("Tasks"),
    "/routines": gt("Routines"),
    "/workflows": gt("Workflows"),
    "/files": gt("Files"),
    "/activity": gt("Activity"),
  };

  const items = new Map<string, NavItem>();
  items.set("new-chat", {
    id: "new-chat",
    label: gt("New chat"),
    icon: <SquarePenIcon />,
    active: false,
    onClick: (event) => onNewChat(event),
    badge: newChatShortcutLabel ? (
      <span className="text-muted-foreground text-xs">{newChatShortcutLabel}</span>
    ) : null,
  });
  for (const page of PAGES) {
    const Icon = page.icon;
    items.set(`page:${page.to}`, {
      id: `page:${page.to}`,
      label: pageLabels[page.to] ?? page.to,
      icon: <Icon />,
      active:
        pathname === page.to ||
        (page.to === "/tasks" && (pathname === "/board" || pathname === "/calendar")),
      link: <Link to={page.to} />,
      badge:
        page.to === "/tasks" && needsYou > 0 ? (
          <span className="text-warning text-xs">
            {gt("{count} need you", { count: needsYou })}
          </span>
        ) : null,
    });
  }
  for (const mod of sidebarMods(mods)) {
    items.set(modItem(mod.id), {
      id: modItem(mod.id),
      label: mod.name,
      icon: <ModIcon mod={mod} />,
      active: pathname === `/mods/${mod.id}`,
      link: <Link to="/mods/$modId" params={{ modId: mod.id }} />,
      mod,
    });
  }

  const layout = resolveSidebarLayout(prefs.sidebarLayout, [...items.keys()]);
  const save = (next: SidebarLayout) => setVznPrefs({ sidebarLayout: next });
  const sectionTitle = (section: SidebarSection) =>
    section.title || (section.id === MODS_SECTION ? gt("Mods") : "");

  const newSection = () => {
    const id = randomUUID();
    save(addSection(layout, id, gt("New section")));
    setRenaming(id);
  };

  const showMenu = async <T extends string>(
    event: MouseEvent,
    menu: ReadonlyArray<ContextMenuItem<T>>,
  ): Promise<T | null> => {
    event.preventDefault();
    const api = readLocalApi();
    if (!api) return null;
    const source: ContextMenuSource = contextMenuSourceOf(event);
    return api.contextMenu.show(menu, { x: event.clientX, y: event.clientY }, source);
  };

  const itemMenu = async (event: MouseEvent, item: NavItem) => {
    const others = layout.sections.filter(
      (section) => !section.items.includes(item.id) && sectionTitle(section) !== "",
    );
    const first = layout.sections[0];
    const targets = [
      ...(first && !first.items.includes(item.id) && sectionTitle(first) === ""
        ? [{ id: `move:${first.id}`, label: gt("Top") }]
        : []),
      ...others.map((section) => ({ id: `move:${section.id}`, label: sectionTitle(section) })),
    ];
    const clicked = await showMenu(event, [
      ...(item.mod ? [{ id: "change", label: gt("Change with Claude"), icon: "bot" }] : []),
      ...(targets.length > 0 ? [{ id: "move", label: gt("Move to"), children: targets }] : []),
      { id: "new-section", label: gt("New section") },
      {
        id: "hide",
        label: item.mod ? gt("Unpin from sidebar") : gt("Hide from sidebar"),
        separatorBefore: true,
      },
      ...(item.mod ? [{ id: "off", label: gt("Turn off") }] : []),
      ...(item.mod ? [{ id: "manage", label: gt("Manage mods"), icon: "settings" }] : []),
    ]);
    if (clicked === null) return;
    if (clicked.startsWith("move:")) {
      save(moveItem(layout, item.id, { sectionId: clicked.slice(5), beforeItem: null }));
    } else if (clicked === "change" && item.mod) setChanging(item.mod);
    else if (clicked === "new-section") newSection();
    else if (clicked === "hide") {
      if (item.mod) void setSwitches(item.mod.id, { pinned: false });
      else save(hideItem(layout, item.id));
    } else if (clicked === "off" && item.mod) void setSwitches(item.mod.id, { enabled: false });
    else if (clicked === "manage") void navigate({ to: "/settings/mods" });
  };

  const sectionMenu = async (event: MouseEvent, section: SidebarSection) => {
    const clicked = await showMenu(event, [
      { id: "rename", label: gt("Rename") },
      { id: "collapse", label: section.collapsed ? gt("Expand") : gt("Collapse") },
      { id: "new-section", label: gt("New section") },
      ...(layout.sections.length > 1
        ? [{ id: "remove", label: gt("Remove section"), destructive: true, separatorBefore: true }]
        : []),
    ]);
    if (clicked === "rename") setRenaming(section.id);
    if (clicked === "collapse")
      save(updateSection(layout, section.id, { collapsed: !section.collapsed }));
    if (clicked === "new-section") newSection();
    if (clicked === "remove") save(removeSection(layout, section.id));
  };

  const hiddenMenu = async (event: MouseEvent) => {
    const clicked = await showMenu(
      event,
      layout.hidden.map((id) => ({ id, label: items.get(id)?.label ?? id })),
    );
    if (clicked) save(showItem(layout, clicked));
  };

  const endDrag = () => {
    setDrag(null);
    setDrop(null);
  };

  const onItemDragOver = (event: DragEvent, section: SidebarSection, index: number) => {
    if (drag?.kind !== "item") return;
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const beforeItem = after ? (section.items[index + 1] ?? null) : section.items[index]!;
    setDrop({ sectionId: section.id, beforeItem });
  };

  const onDropHere = (event: DragEvent) => {
    event.preventDefault();
    if (drag?.kind === "item" && drop && "sectionId" in drop) {
      save(moveItem(layout, drag.id, drop));
    } else if (drag?.kind === "section" && drop && "sectionBefore" in drop) {
      save(moveSection(layout, drag.id, drop.sectionBefore));
    }
    endDrag();
  };

  const indicator = (show: boolean) =>
    show ? <div aria-hidden className="mx-2 h-0.5 rounded-full bg-primary" /> : null;

  return (
    <div className="border-b py-1.5">
      <SidebarGroup>
        <SidebarMenu onDrop={onDropHere} onDragEnd={endDrag}>
          {layout.sections.map((section) => {
            const title = sectionTitle(section);
            const headerless = section.id === MAIN_SECTION && title === "";
            const isModsHome = section.items.some(isModItem) || section.id === MODS_SECTION;
            const dropBeforeSection =
              drop !== null && "sectionBefore" in drop && drop.sectionBefore === section.id;
            return (
              <div
                key={section.id}
                className={cn(drag?.kind === "section" && drag.id === section.id && "opacity-50")}
              >
                {indicator(dropBeforeSection)}
                {headerless ? null : (
                  <SidebarMenuItem
                    draggable={renaming !== section.id}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      setDrag({ kind: "section", id: section.id });
                    }}
                    onDragOver={(event) => {
                      if (drag === null) return;
                      event.preventDefault();
                      setDrop(
                        drag.kind === "section"
                          ? { sectionBefore: section.id }
                          : { sectionId: section.id, beforeItem: section.items[0] ?? null },
                      );
                    }}
                    onContextMenu={(event) => void sectionMenu(event, section)}
                  >
                    <div className="group/section flex h-6 items-center gap-1 pr-1 pl-2 text-muted-foreground text-xs">
                      <button
                        type="button"
                        aria-label={
                          section.collapsed
                            ? gt("Expand {title}", { title })
                            : gt("Collapse {title}", { title })
                        }
                        onClick={() =>
                          save(updateSection(layout, section.id, { collapsed: !section.collapsed }))
                        }
                        className="-ml-1 inline-flex size-4 items-center justify-center rounded hover:text-foreground"
                      >
                        <ChevronRightIcon
                          className={cn(
                            "size-3 transition-transform",
                            !section.collapsed && "rotate-90",
                          )}
                        />
                      </button>
                      {renaming === section.id ? (
                        <input
                          autoFocus
                          defaultValue={title}
                          aria-label={gt("Section name")}
                          className="h-5 min-w-0 flex-1 rounded border bg-background px-1 text-foreground text-xs outline-none"
                          onBlur={(event) => {
                            save(
                              updateSection(layout, section.id, {
                                title: event.target.value.trim(),
                              }),
                            );
                            setRenaming(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") setRenaming(null);
                          }}
                        />
                      ) : (
                        <span
                          className="flex-1 truncate"
                          onDoubleClick={() => setRenaming(section.id)}
                        >
                          {title || gt("Untitled")}
                        </span>
                      )}
                      {isModsHome ? (
                        <button
                          type="button"
                          aria-label={gt("New mod")}
                          onClick={() => setBuilding(true)}
                          className="inline-flex size-5 items-center justify-center rounded-md hover:bg-accent hover:text-foreground"
                        >
                          <PlusIcon className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </SidebarMenuItem>
                )}
                {section.collapsed
                  ? null
                  : section.items.map((id, index) => {
                      const item = items.get(id);
                      if (!item) return null;
                      const showLine =
                        drop !== null &&
                        "sectionId" in drop &&
                        drop.sectionId === section.id &&
                        drop.beforeItem === id &&
                        drag?.id !== id;
                      return (
                        <SidebarMenuItem
                          key={id}
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = "move";
                            setDrag({ kind: "item", id });
                          }}
                          onDragOver={(event) => onItemDragOver(event, section, index)}
                          onContextMenu={(event) => void itemMenu(event, item)}
                        >
                          {indicator(showLine)}
                          <div className={cn(drag?.id === id && "opacity-50")}>
                            <SidebarMenuButton
                              size="sm"
                              isActive={item.active}
                              {...(item.link ? { render: item.link } : {})}
                              {...(item.onClick ? { onClick: item.onClick } : {})}
                            >
                              {item.icon}
                              <span className="flex-1 truncate">{item.label}</span>
                              {item.badge}
                            </SidebarMenuButton>
                          </div>
                        </SidebarMenuItem>
                      );
                    })}
                {!section.collapsed &&
                section.id === MODS_SECTION &&
                !section.items.some(isModItem) ? (
                  <SidebarMenuItem>
                    <SidebarMenuButton size="sm" onClick={() => setBuilding(true)}>
                      <BlocksIcon />
                      <span className="flex-1 text-muted-foreground">{gt("Build a mod")}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ) : null}
                {indicator(
                  drop !== null &&
                    "sectionId" in drop &&
                    drop.sectionId === section.id &&
                    drop.beforeItem === null &&
                    !section.collapsed,
                )}
              </div>
            );
          })}
          <SidebarMenuItem
            onDragOver={(event) => {
              if (drag?.kind !== "section") return;
              event.preventDefault();
              setDrop({ sectionBefore: null });
            }}
          >
            {indicator(drop !== null && "sectionBefore" in drop && drop.sectionBefore === null)}
            <div className="flex h-6 items-center gap-3 px-2 text-muted-foreground text-xs">
              <button
                type="button"
                onClick={newSection}
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                <PlusIcon className="size-3" />
                {gt("New section")}
              </button>
              {layout.hidden.length > 0 ? (
                <button
                  type="button"
                  onClick={(event) => void hiddenMenu(event)}
                  className="hover:text-foreground"
                >
                  {gt("{count} hidden", { count: layout.hidden.length })}
                </button>
              ) : null}
            </div>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      {building ? <NewModDialog onClose={() => setBuilding(false)} /> : null}
      {changing ? <NewModDialog existing={changing} onClose={() => setChanging(null)} /> : null}
    </div>
  );
}
