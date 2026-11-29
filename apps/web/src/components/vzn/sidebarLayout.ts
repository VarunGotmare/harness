/**
 * The top of the sidebar as the user arranged it: sections of items, where an item is a built-in
 * page (`page:/tasks`), New chat (`new-chat`) or a pinned mod (`mod:<id>`). Saved per device.
 */
export interface SidebarSection {
  readonly id: string;
  /** Empty for the first, headerless section. */
  readonly title: string;
  readonly collapsed?: boolean;
  readonly items: ReadonlyArray<string>;
}

export interface SidebarLayout {
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly hidden: ReadonlyArray<string>;
}

export const MAIN_SECTION = "main";
// Older layouts kept mods in an untitled section of this id; it now folds into the one above.
const LEGACY_MODS_SECTION = "mods";

export const modItem = (id: string) => `mod:${id}`;
export const isModItem = (item: string) => item.startsWith("mod:");

/**
 * Places every available item exactly once. Saved order wins; items that no longer exist drop out,
 * and new ones join the end of the first section, or for mods the section holding most mods.
 */
export function resolveSidebarLayout(
  saved: SidebarLayout | null,
  available: ReadonlyArray<string>,
): SidebarLayout {
  const exists = new Set(available);
  const hidden = (saved?.hidden ?? []).filter((item) => exists.has(item));
  const placed = new Set<string>(hidden);
  const merged: SidebarSection[] = [];
  for (const section of saved?.sections ?? []) {
    const previous = merged.at(-1);
    if (previous && section.id === LEGACY_MODS_SECTION && section.title === "") {
      merged[merged.length - 1] = { ...previous, items: [...previous.items, ...section.items] };
    } else merged.push(section);
  }
  const sections = merged.map((section) => ({
    ...section,
    items: section.items.filter((item) => {
      if (!exists.has(item) || placed.has(item)) return false;
      placed.add(item);
      return true;
    }),
  }));
  if (sections.length === 0) sections.push({ id: MAIN_SECTION, title: "", items: [] });

  const modHome =
    sections
      .map((section, index) => ({ index, mods: section.items.filter(isModItem).length }))
      .toSorted((a, b) => b.mods - a.mods)
      .find((entry) => entry.mods > 0)?.index ?? 0;
  for (const item of available) {
    if (placed.has(item)) continue;
    const target = isModItem(item) ? modHome : 0;
    sections[target] = { ...sections[target]!, items: [...sections[target]!.items, item] };
  }
  return { sections, hidden };
}

export interface DropTarget {
  readonly sectionId: string;
  /** Insert before this item; null appends to the section. */
  readonly beforeItem: string | null;
}

export function moveItem(layout: SidebarLayout, item: string, target: DropTarget): SidebarLayout {
  if (target.beforeItem === item) return layout;
  const sections = layout.sections.map((section) => ({
    ...section,
    items: section.items.filter((candidate) => candidate !== item),
  }));
  return {
    hidden: layout.hidden.filter((candidate) => candidate !== item),
    sections: sections.map((section) => {
      if (section.id !== target.sectionId) return section;
      const index = target.beforeItem === null ? -1 : section.items.indexOf(target.beforeItem);
      const items = [...section.items];
      items.splice(index < 0 ? items.length : index, 0, item);
      return { ...section, items, collapsed: false };
    }),
  };
}

/** Moves a section before another one, or to the end when `beforeSection` is null. */
export function moveSection(
  layout: SidebarLayout,
  sectionId: string,
  beforeSection: string | null,
): SidebarLayout {
  const moving = layout.sections.find((section) => section.id === sectionId);
  if (!moving || sectionId === beforeSection) return layout;
  const rest = layout.sections.filter((section) => section.id !== sectionId);
  const index = beforeSection === null ? -1 : rest.findIndex((s) => s.id === beforeSection);
  rest.splice(index < 0 ? rest.length : index, 0, moving);
  return { ...layout, sections: rest };
}

export function addSection(layout: SidebarLayout, id: string, title: string): SidebarLayout {
  return { ...layout, sections: [...layout.sections, { id, title, items: [] }] };
}

export function updateSection(
  layout: SidebarLayout,
  sectionId: string,
  patch: Partial<Pick<SidebarSection, "title" | "collapsed">>,
): SidebarLayout {
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.id === sectionId ? { ...section, ...patch } : section,
    ),
  };
}

/** Removes a section; its items join the section above it (or below, for the first one). */
export function removeSection(layout: SidebarLayout, sectionId: string): SidebarLayout {
  const index = layout.sections.findIndex((section) => section.id === sectionId);
  if (index < 0 || layout.sections.length === 1) return layout;
  const removed = layout.sections[index]!;
  const heir = index > 0 ? index - 1 : 1;
  return {
    ...layout,
    sections: layout.sections.flatMap((section, position) => {
      if (position === index) return [];
      if (position !== heir) return [section];
      return [{ ...section, items: [...section.items, ...removed.items] }];
    }),
  };
}

export function hideItem(layout: SidebarLayout, item: string): SidebarLayout {
  return {
    sections: layout.sections.map((section) => ({
      ...section,
      items: section.items.filter((candidate) => candidate !== item),
    })),
    hidden: [...layout.hidden.filter((candidate) => candidate !== item), item],
  };
}

export function showItem(layout: SidebarLayout, item: string): SidebarLayout {
  const first = layout.sections[0];
  if (!first) return layout;
  return moveItem(layout, item, { sectionId: first.id, beforeItem: null });
}
