import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { COORDINATOR_TAG } from "./agents";
import {
  isSpaceFolder,
  isSpaceThread,
  listSpaceEntries,
  listSpaces,
  spaceFolderPath,
  spaceOrchestratorKeys,
  spaceThreadState,
} from "./spaces";

const thread = (
  id: string,
  options: {
    readonly parent?: string;
    readonly root?: string;
    readonly tags?: ReadonlyArray<string>;
    readonly running?: boolean;
    readonly asks?: boolean;
    readonly settled?: boolean;
  } = {},
) =>
  ({
    environmentId: "env",
    id,
    projectId: "project",
    title: id,
    lineage: {
      parentThreadId: options.parent ?? null,
      relationshipToParent: options.parent ? "subagent" : null,
      rootThreadId: options.root ?? id,
    },
    source: { tags: options.tags ?? [] },
    archivedAt: null,
    settledOverride: options.settled ? "settled" : null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    runtime: options.running ? { status: "running", lastError: null } : null,
    createdAt: "2026-11-29T06:00:00.000Z",
    updatedAt: "2026-11-29T06:00:00.000Z",
  }) as unknown as EnvironmentThreadShell;

const orchestrator = thread("orchestrator", { tags: [COORDINATOR_TAG] });
const asked = thread("asked", { parent: "orchestrator", root: "orchestrator", asks: true });
const working = thread("working", { parent: "orchestrator", root: "orchestrator", running: true });
const finished = thread("finished", { parent: "orchestrator", root: "orchestrator" });
const closed = thread("closed", {
  parent: "orchestrator",
  root: "orchestrator",
  settled: true,
});
const chat = thread("chat");
const all = [orchestrator, asked, working, finished, closed, chat];

describe("spaces", () => {
  it("keeps a Space's orchestrator and its threads out of the chat list", () => {
    const orchestrators = spaceOrchestratorKeys(all);
    expect(all.filter((candidate) => !isSpaceThread(candidate, orchestrators))).toEqual([chat]);
  });

  it("sorts threads by what they need", () => {
    expect([asked, working, finished, closed].map(spaceThreadState)).toEqual([
      "needs-you",
      "working",
      "review",
      "done",
    ]);
  });

  it("lists each Space with its threads and counts", () => {
    const [space, ...rest] = listSpaces(all);
    expect(rest).toEqual([]);
    expect(space?.threads.map((candidate) => candidate.id)).toEqual([
      "asked",
      "working",
      "finished",
      "closed",
    ]);
    expect(space?.needsYou).toBe(1);
    expect(space?.working).toBe(1);
    expect(space?.inReview).toBe(1);
  });
});

describe("space folders", () => {
  it("puts a Space in its own folder under the projects folder, never reusing one", () => {
    const taken = new Set(["/home/me/.vzn/projects/spaces/launch-week"]);
    expect(spaceFolderPath("/home/me/.vzn/projects", "Launch week!", taken)).toBe(
      "/home/me/.vzn/projects/spaces/launch-week-2",
    );
    expect(spaceFolderPath("C:\\Users\\me\\.vzn\\projects", "API", new Set())).toBe(
      "C:\\Users\\me\\.vzn\\projects\\spaces\\api",
    );
  });

  it("knows a Space folder from a folder the user picked", () => {
    expect(isSpaceFolder("/home/me/.vzn/projects/spaces/api", "/home/me/.vzn/projects")).toBe(true);
    expect(isSpaceFolder("/home/me/code/api", "/home/me/.vzn/projects")).toBe(false);
    expect(isSpaceFolder("/home/me/.vzn/projects/spaces/api", null)).toBe(false);
  });

  it("lists new Spaces without an orchestrator, archived ones, and older orchestrator Spaces", () => {
    const project = (id: string, workspaceRoot: string, archivedAt: string | null = null) => ({
      environmentId: "env",
      id,
      title: id,
      workspaceRoot,
      createdAt: "2026-11-29T05:00:00.000Z",
      updatedAt: "2026-11-29T05:00:00.000Z",
      pinnedAt: null,
      archivedAt,
    });
    const entries = listSpaceEntries(
      [
        project("fresh", "/p/spaces/fresh"),
        project("old", "/p/spaces/old", "2026-11-29T07:00:00.000Z"),
        project("project", "/code/app"),
        project("chats", "/code/chats"),
      ],
      [thread("lead", { tags: [COORDINATOR_TAG] })],
      () => "/p",
    );
    expect(entries.map((entry) => [entry.project.id, entry.archived, entry.ownFolder])).toEqual([
      ["project", false, false],
      ["fresh", false, true],
      ["old", true, true],
    ]);
  });

  it("keeps every thread started in a Space's own project, even with no orchestrator", () => {
    const space = {
      environmentId: "env",
      id: "project",
      title: "Space",
      workspaceRoot: "/p/spaces/space",
      createdAt: "2026-11-29T05:00:00.000Z",
      updatedAt: "2026-11-29T05:00:00.000Z",
      pinnedAt: null,
      archivedAt: null,
    };
    const started = thread("started");
    const asking = thread("asking", { asks: true });
    const [entry] = listSpaceEntries([space], [started, asking], () => "/p");
    expect(entry?.orchestrator).toBeNull();
    expect(entry?.threads.map((candidate) => candidate.id)).toEqual(["started", "asking"]);
    expect(entry?.needsYou).toBe(1);

    const spaceProjects = new Set(["env:project"]);
    expect(isSpaceThread(started, new Set(), spaceProjects)).toBe(true);
    expect(listSpaces([orchestrator, chat], spaceProjects)[0]?.threads).toEqual([chat]);
  });
});
