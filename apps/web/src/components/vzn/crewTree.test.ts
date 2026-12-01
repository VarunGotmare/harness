import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "./agents";
import { buildCrewTree, crewNodeIsLive, crewNodeState, flattenCrewTree } from "./crewTree";

const roster = (...names: string[]) => JSON.stringify(names.map((name) => ({ name })));
const batman = toVznAgent({
  name: "batman",
  filePath: "",
  prompt: "",
  description: "",
  color: "purple",
  sidekicks: roster("Robin", "Alfred"),
} as never);
const bob = toVznAgent({ name: "mason", filePath: "", prompt: "", description: "" } as never);
const agents = [batman, bob];

const RUNNING = { status: "running", lastError: null };

const thread = (
  id: string,
  options: {
    readonly title?: string;
    readonly parent?: string;
    readonly tags?: ReadonlyArray<string>;
    readonly native?: boolean;
    readonly running?: boolean;
    readonly at?: string;
    readonly doneAt?: string;
    readonly activityRunStatus?: string | null;
  } = {},
) => {
  const at = options.at ?? "2026-12-01T10:00:00.000Z";
  return {
    environmentId: "env",
    id,
    projectId: "project",
    title: options.title ?? id,
    lineage: {
      parentThreadId: options.parent ?? null,
      relationshipToParent: options.parent ? "subagent" : null,
      rootThreadId: "root",
    },
    source: {
      tags: options.tags ?? [],
      creationSource: options.native ? "provider" : "mcp",
      ...(options.activityRunStatus === undefined
        ? {}
        : { activityRunStatus: options.activityRunStatus }),
    },
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    runtime: options.running ? RUNNING : null,
    latestRun: { startedAt: at, completedAt: options.running ? null : (options.doneAt ?? at) },
    createdAt: at,
    updatedAt: options.doneAt ?? at,
  } as unknown as EnvironmentThreadShell;
};

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

describe("buildCrewTree", () => {
  it("nests native and delegated subagents under their crew task", () => {
    const tree = buildCrewTree(
      [
        thread("task", { title: "[Batman] Research the SDK", running: true }),
        thread("native", { parent: "task", native: true, running: true, at: at(1) }),
        thread("handed", { parent: "task", title: "[Mason] Build it", running: true, at: at(2) }),
        thread("deep", { parent: "handed", native: true, running: true, at: at(3) }),
        thread("loose", { title: "No crew here" }),
      ],
      agents,
    );
    expect(tree).toHaveLength(1);
    const [task] = tree;
    expect(task!.kind).toBe("task");
    expect(task!.name).toBe("Batman");
    expect(task!.title).toBe("Research the SDK");
    expect(task!.children.map((node) => [node.kind, node.name, node.native])).toEqual([
      ["sidekick", "Robin", true],
      ["crew", "Mason", false],
    ]);
    // A sidekick of Mason's work is named from Mason's roster, which is empty.
    expect(task!.children[1]!.children[0]!.name).toBe("Mason · 1");
    expect(flattenCrewTree(tree).map((node) => node.depth)).toEqual([0, 1, 1, 2]);
    expect(crewNodeIsLive(task!)).toBe(true);
  });

  it("names an untitled delegated child as a sidekick of its parent's agent", () => {
    const tree = buildCrewTree(
      [
        thread("task", { title: "[Batman] Look", running: true }),
        // Delegated children inherit the lead's tags, so only the title can name another agent.
        thread("child", { parent: "task", tags: ["agent:batman"], running: true, at: at(1) }),
      ],
      agents,
    );
    expect(tree[0]!.children[0]).toMatchObject({ kind: "sidekick", name: "Robin", native: false });
    expect(tree[0]!.children[0]!.look?.name).toBe("Robin");
  });

  it("shares one roster across all of an agent's tasks", () => {
    const tree = buildCrewTree(
      [
        thread("a", { title: "[Batman] One", running: true }),
        thread("b", { title: "[Batman] Two", running: true, at: at(1) }),
        thread("a1", { parent: "a", native: true, running: true, at: at(2) }),
        thread("b1", { parent: "b", native: true, running: true, at: at(3) }),
        thread("b2", { parent: "b", native: true, running: true, at: at(4) }),
      ],
      agents,
    );
    expect(flattenCrewTree(tree).map((node) => node.name)).toEqual([
      "Batman",
      "Robin",
      "Batman",
      "Alfred",
      "Batman · 1",
    ]);
  });

  it("frees a helper's name once its task ended, even if its own shell updated later", () => {
    const tree = buildCrewTree(
      [
        thread("one", { title: "[Batman] One", at: at(1), doneAt: at(5) }),
        thread("a", { parent: "one", native: true, at: at(2), doneAt: at(9) }),
        thread("two", { title: "[Batman] Two", running: true, at: at(6) }),
        thread("b", { parent: "two", native: true, running: true, at: at(7) }),
      ],
      agents,
    );
    expect(flattenCrewTree(tree).map((node) => node.name)).toEqual([
      "Batman",
      "Robin",
      "Batman",
      "Robin",
    ]);
  });

  it("roots at the threads asked for, even without a crew agent", () => {
    const tree = buildCrewTree(
      [thread("plain"), thread("kid", { parent: "plain", native: true, at: at(1) })],
      agents,
      { roots: ["env:plain"] },
    );
    expect(tree[0]!.children[0]!.kind).toBe("sidekick");
    expect(tree[0]!.children[0]!.sidekick).toBeNull();
  });

  it("reads a native subagent as running from its shell's activity run", () => {
    const tree = buildCrewTree(
      [
        thread("task", { title: "[Batman] Look", running: true }),
        thread("a", { parent: "task", native: true, at: at(1), activityRunStatus: "running" }),
        thread("b", { parent: "task", native: true, at: at(2), activityRunStatus: "running" }),
        thread("c", { parent: "task", native: true, at: at(3), activityRunStatus: null }),
      ],
      agents,
    );
    expect(tree[0]!.children.map((node) => [node.name, crewNodeState(node.thread)])).toEqual([
      ["Robin", "running"],
      ["Alfred", "running"],
      ["Batman · 1", "completed"],
    ]);
  });

  it("takes a native subagent's status from its parent's run when given", () => {
    const tree = buildCrewTree(
      [
        thread("task", { title: "[Batman] Look", running: true }),
        thread("a", { parent: "task", native: true, at: at(1) }),
        thread("b", { parent: "task", native: true, at: at(2) }),
      ],
      agents,
      {
        native: new Map([
          ["env:a", { status: "running", completedAt: null }],
          ["env:b", { status: "failed", completedAt: at(3) }],
        ]),
      },
    );
    expect(tree[0]!.children.map((node) => [node.name, node.state])).toEqual([
      ["Robin", "running"],
      ["Alfred", "failed"],
    ]);
  });

  it("survives a lineage cycle", () => {
    const tree = buildCrewTree(
      [
        thread("x", { title: "[Batman] X", parent: "y" }),
        thread("y", { title: "[Batman] Y", parent: "x" }),
      ],
      agents,
      { roots: ["env:x"] },
    );
    expect(flattenCrewTree(tree).map((node) => node.thread.id)).toEqual(["x", "y"]);
  });
});
