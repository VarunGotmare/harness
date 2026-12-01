import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  agentState,
  COORDINATOR_TAG,
  crewCardTask,
  formatElapsed,
  threadsByAgent,
  type VznAgent,
  outdatedStarterAgents,
  STARTER_CREW,
} from "./agents";

describe("formatElapsed", () => {
  const start = "2026-11-30T10:00:00.000Z";
  const startMs = Date.parse(start);

  it("counts from the start to the given now, so a ticking clock moves it", () => {
    expect(formatElapsed(start, startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs + 1_000)).toBe("0:01");
    expect(formatElapsed(start, startMs + 75_000)).toBe("1:15");
    expect(formatElapsed(start, startMs + 61 * 60_000)).toBe("61:00");
  });

  it("shows 0:00 for a missing, bad or future start", () => {
    expect(formatElapsed(null, startMs)).toBe("0:00");
    expect(formatElapsed(undefined, startMs)).toBe("0:00");
    expect(formatElapsed("not a date", startMs)).toBe("0:00");
    expect(formatElapsed(start, startMs - 5_000)).toBe("0:00");
  });
});

const task = (
  title: string,
  options: { readonly status?: string; readonly asks?: boolean; readonly archived?: boolean } = {},
) =>
  ({
    title,
    archivedAt: options.archived ? "2026-11-30T09:00:00.000Z" : null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    runtime: options.status ? { status: options.status, lastError: null } : null,
  }) as unknown as EnvironmentThreadShell;

describe("crewCardTask", () => {
  it("is null when the agent has no tasks", () => {
    expect(crewCardTask([])).toBeNull();
  });

  it("shows the newest task as the last one while the agent is idle", () => {
    expect(crewCardTask([task("[Bob] Ship the fix"), task("[Bob] Older")])).toEqual({
      kind: "last",
      title: "Ship the fix",
    });
  });

  it("shows the running task as working, even when a newer one is done", () => {
    expect(
      crewCardTask([task("[Bob] Done one"), task("[Bob] Build it", { status: "running" })]),
    ).toEqual({ kind: "working", title: "Build it" });
  });

  it("counts a task waiting on you as working", () => {
    expect(crewCardTask([task("[Bob] Needs approval", { asks: true })])).toEqual({
      kind: "working",
      title: "Needs approval",
    });
  });

  it("ignores archived tasks when deciding what is running", () => {
    expect(
      crewCardTask([
        task("[Bob] Newest"),
        task("[Bob] Old", { status: "running", archived: true }),
      ]),
    ).toEqual({ kind: "last", title: "Newest" });
  });

  it("prefers the newest unarchived task as the last one", () => {
    expect(crewCardTask([task("[Bob] Archived", { archived: true }), task("[Bob] Kept")])).toEqual({
      kind: "last",
      title: "Kept",
    });
  });

  it("falls back to an archived task when every task is archived", () => {
    expect(crewCardTask([task("[Bob] Only one", { archived: true })])).toEqual({
      kind: "last",
      title: "Only one",
    });
  });

  it("has no pill for a task with an empty title", () => {
    expect(crewCardTask([task("[Bob]  ")])).toBeNull();
  });
});

describe("threadsByAgent lead ownership", () => {
  const agents = [
    { name: "kratos", label: "Kratos", lead: true },
    { name: "bob", label: "Bob", lead: false },
  ] as unknown as ReadonlyArray<VznAgent>;
  const thread = (
    id: string,
    title: string,
    options: {
      readonly status?: string;
      readonly parent?: string;
      readonly tags?: ReadonlyArray<string>;
    } = {},
  ) =>
    ({
      id,
      title,
      createdAt: `2026-12-01T10:00:0${id.length}.000Z`,
      deletedAt: null,
      archivedAt: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { parentThreadId: options.parent ?? null },
      source: { tags: options.tags ?? [] },
      runtime: options.status ? { status: options.status, lastError: null } : null,
    }) as unknown as EnvironmentThreadShell;

  it("reads the lead as working while its orchestrator chat runs", () => {
    const byAgent = threadsByAgent(
      [
        thread("a", "Fix the status line", { status: "running" }),
        thread("bb", "[Bob] Build it", { parent: "a" }),
      ],
      agents,
    );
    const lead = byAgent.get("kratos") ?? [];
    expect(lead.map((item) => item.id)).toEqual(["a"]);
    expect(agentState(lead)).toBe("working");
  });

  it("leaves a running chat that never coordinated alone", () => {
    const byAgent = threadsByAgent([thread("a", "Quick question", { status: "running" })], agents);
    expect(byAgent.get("kratos")).toBeUndefined();
  });

  it("gives the lead a chat that handed work to the crew, and the crew its task", () => {
    const byAgent = threadsByAgent(
      [thread("a", "Plan the release"), thread("bb", "[Bob] Build it", { parent: "a" })],
      agents,
    );
    expect((byAgent.get("kratos") ?? []).map((item) => item.id)).toEqual(["a"]);
    expect((byAgent.get("bob") ?? []).map((item) => item.id)).toEqual(["bb"]);
  });

  it("gives the lead a project coordinator thread", () => {
    const byAgent = threadsByAgent([thread("a", "Project", { tags: [COORDINATOR_TAG] })], agents);
    expect(byAgent.get("kratos")?.length).toBe(1);
  });

  it("leaves an idle plain chat and untagged child threads alone", () => {
    const byAgent = threadsByAgent(
      [thread("a", "Old chat"), thread("bb", "Side run", { parent: "a", status: "running" })],
      agents,
    );
    expect(byAgent.get("kratos")).toBeUndefined();
  });
});

describe("outdatedStarterAgents", () => {
  const lead = STARTER_CREW.find((agent) => agent.name === "homelander")!;
  const olderPrompt =
    "Your name in VZN is Homelander, and you are the lead agent. Read the task, make a short plan, then hand each part to the crew member best suited for it. Do small things yourself. Ask before anything irreversible, and finish with a short summary of what each agent did.";
  const file = (prompt: string) => ({
    ...lead,
    prompt,
    faceStyle: "comic",
    filePath: "/home/user/.claude/agents/homelander.md",
  });

  it("brings a starter file nobody edited up to the current prompt, keeping its other fields", () => {
    expect(outdatedStarterAgents([file(`${olderPrompt}\n`)])).toEqual([
      {
        agent: { ...lead, faceStyle: "comic", prompt: lead.prompt },
        expectedPrompt: `${olderPrompt}\n`,
      },
    ]);
  });

  it("leaves edited, current and custom agents alone", () => {
    expect(outdatedStarterAgents([file(`${olderPrompt} Always use cards.`)])).toEqual([]);
    expect(outdatedStarterAgents([file(lead.prompt)])).toEqual([]);
    expect(
      outdatedStarterAgents([
        { name: "kratos-lead", description: "Lead.", prompt: olderPrompt, filePath: "k" },
      ]),
    ).toEqual([]);
  });
});
