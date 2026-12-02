import { expect, it } from "vite-plus/test";

import { isOsJunk } from "./osJunk";

it("tells system files from the user's, dotfiles included", () => {
  for (const path of [".DS_Store", "reports/.DS_Store", "Thumbs.db", "a/._b.md"])
    expect(isOsJunk(path)).toBe(true);
  for (const path of [".gitignore", "reports/a.md", ".DS_Store/notes.md", "Thumbs.db.md"])
    expect(isOsJunk(path)).toBe(false);
});
