import { describe, expect, it } from "vite-plus/test";

import {
  addSection,
  hideItem,
  moveItem,
  moveSection,
  removeSection,
  resolveSidebarLayout,
  showItem,
  type SidebarLayout,
} from "./sidebarLayout";

const items = (layout: SidebarLayout) => layout.sections.map((section) => section.items);

describe("resolveSidebarLayout", () => {
  it("puts pages in the first section and mods in the mods section by default", () => {
    const layout = resolveSidebarLayout(null, ["new-chat", "page:/tasks", "mod:a", "mod:b"]);
    expect(items(layout)).toEqual([
      ["new-chat", "page:/tasks"],
      ["mod:a", "mod:b"],
    ]);
  });

  it("keeps saved order, drops missing items and sends new mods where most mods live", () => {
    const saved: SidebarLayout = {
      sections: [
        { id: "main", title: "", items: ["page:/tasks", "gone"] },
        { id: "work", title: "Work", items: ["mod:a", "new-chat"] },
        { id: "mods", title: "", items: [] },
      ],
      hidden: ["page:/agents"],
    };
    const layout = resolveSidebarLayout(saved, [
      "new-chat",
      "page:/tasks",
      "page:/agents",
      "page:/usage",
      "mod:a",
      "mod:b",
    ]);
    expect(items(layout)).toEqual([
      ["page:/tasks", "page:/usage"],
      ["mod:a", "new-chat", "mod:b"],
      [],
    ]);
    expect(layout.hidden).toEqual(["page:/agents"]);
  });
});

describe("editing", () => {
  const base = resolveSidebarLayout(null, ["new-chat", "page:/tasks", "mod:a"]);

  it("moves an item into another section before a given item", () => {
    const moved = moveItem(base, "page:/tasks", { sectionId: "mods", beforeItem: "mod:a" });
    expect(items(moved)).toEqual([["new-chat"], ["page:/tasks", "mod:a"]]);
  });

  it("adds, reorders and removes sections, keeping the removed section's items", () => {
    const withWork = addSection(base, "work", "Work");
    const reordered = moveSection(withWork, "work", "main");
    expect(reordered.sections.map((section) => section.id)).toEqual(["work", "main", "mods"]);
    const moved = moveItem(reordered, "mod:a", { sectionId: "work", beforeItem: null });
    expect(items(removeSection(moved, "work"))).toEqual([["new-chat", "page:/tasks", "mod:a"], []]);
  });

  it("hides and shows an item", () => {
    const hidden = hideItem(base, "page:/tasks");
    expect(hidden.hidden).toEqual(["page:/tasks"]);
    const shown = showItem(hidden, "page:/tasks");
    expect(shown.hidden).toEqual([]);
    expect(items(shown)[0]).toEqual(["new-chat", "page:/tasks"]);
  });
});
