import type { ProjectEntry } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { childrenOf } from "./ProjectContext";

it("leaves out files the system makes, whichever folder they are in", () => {
  const entry = (path: string, kind: ProjectEntry["kind"] = "file"): ProjectEntry => ({
    path,
    kind,
  });
  const entries = [
    entry(".DS_Store"),
    entry("Thumbs.db"),
    entry("desktop.ini"),
    entry("._notes.md"),
    entry("notes.md"),
    entry(".claude", "directory"),
    entry("reports", "directory"),
    entry("reports/.DS_Store"),
  ];
  expect(childrenOf(entries, "").map(({ path }) => path)).toEqual([
    ".claude",
    "reports",
    "notes.md",
  ]);
  expect(childrenOf(entries, "reports")).toEqual([]);
});
