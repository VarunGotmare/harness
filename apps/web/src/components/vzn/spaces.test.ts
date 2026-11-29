import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { COORDINATOR_TAG } from "./agents";
import {
  isSpaceThread,
  listSpaces,
  SPACE_DONE_TAG,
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
  tags: [SPACE_DONE_TAG],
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
      "idle",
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
  });
});
