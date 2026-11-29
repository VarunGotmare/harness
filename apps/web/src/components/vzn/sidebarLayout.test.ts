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
  it("puts everything in one section by default", () => {
    const layout = resolveSidebarLayout(null, ["new-chat", "mod:a", "page:/tasks"]);
    expect(items(layout)).toEqual([["new-chat", "mod:a", "page:/tasks"]]);
  });

  it("folds an old untitled mods section into the section above it", () => {
    const saved: SidebarLayout = {
      sections: [
        { id: "main", title: "", items: ["new-chat"] },
        { id: "mods", title: "", items: ["mod:a"] },
      ],
      hidden: [],
    };
    expect(items(resolveSidebarLayout(saved, ["new-chat", "mod:a"]))).toEqual([
      ["new-chat", "mod:a"],
    ]);
  });

  it("keeps saved order, drops missing items and sends new mods where most mods live", () => {
    const saved: SidebarLayout = {
      sections: [
        { id: "main", title: "", items: ["page:/tasks", "gone"] },
        { id: "work", title: "Work", items: ["mod:a", "new-chat"] },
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
    ]);
    expect(layout.hidden).toEqual(["page:/agents"]);
  });
});

describe("editing", () => {
  const base = addSection(
    resolveSidebarLayout(null, ["new-chat", "page:/tasks", "mod:a"]),
    "work",
    "Work",
  );

  it("moves an item into another section before a given item", () => {
    const first = moveItem(base, "mod:a", { sectionId: "work", beforeItem: null });
    const moved = moveItem(first, "page:/tasks", { sectionId: "work", beforeItem: "mod:a" });
    expect(items(moved)).toEqual([["new-chat"], ["page:/tasks", "mod:a"]]);
  });

  it("reorders and removes sections, keeping the removed section's items", () => {
    const reordered = moveSection(base, "work", "main");
    expect(reordered.sections.map((section) => section.id)).toEqual(["work", "main"]);
    const moved = moveItem(reordered, "mod:a", { sectionId: "work", beforeItem: null });
    expect(items(removeSection(moved, "work"))).toEqual([["new-chat", "page:/tasks", "mod:a"]]);
  });

  it("hides and shows an item", () => {
    const hidden = hideItem(base, "page:/tasks");
    expect(hidden.hidden).toEqual(["page:/tasks"]);
    const shown = showItem(hidden, "page:/tasks");
    expect(shown.hidden).toEqual([]);
    expect(items(shown)[0]).toEqual(["new-chat", "mod:a", "page:/tasks"]);
  });
});
