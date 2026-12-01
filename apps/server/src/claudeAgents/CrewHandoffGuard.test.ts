import { describe, expect, it } from "vite-plus/test";

import { crewHandoffGuardHooks, crewMemberForSubagent } from "./CrewHandoffGuard.ts";

const crew = [{ name: "thanos" }, { name: "walter-white" }, { name: "bob" }];

describe("crewMemberForSubagent", () => {
  it("catches a crew agent run as a native subagent type", () => {
    expect(crewMemberForSubagent(crew, { subagent_type: "thanos", prompt: "Audit" })?.name).toBe(
      "thanos",
    );
    expect(crewMemberForSubagent(crew, { subagent_type: "Walter White" })?.name).toBe(
      "walter-white",
    );
  });

  it("catches a generic subagent cast as a crew persona", () => {
    expect(
      crewMemberForSubagent(crew, {
        subagent_type: "general-purpose",
        description: "Thanos security audit",
        prompt: "Review the app.",
      })?.name,
    ).toBe("thanos");
    expect(
      crewMemberForSubagent(crew, {
        subagent_type: "general-purpose",
        description: "Security audit",
        prompt: "You are Thanos, the security agent. Audit the app.",
      })?.name,
    ).toBe("thanos");
    expect(
      crewMemberForSubagent(crew, {
        description: "Design pass",
        prompt: "Use the Walter White persona and review the UI.",
      })?.name,
    ).toBe("walter-white");
  });

  it("leaves plain subagent work alone", () => {
    expect(
      crewMemberForSubagent(crew, {
        subagent_type: "Explore",
        description: "Find the auth code",
        prompt: "Find where sessions are stored.",
      }),
    ).toBeUndefined();
    expect(
      crewMemberForSubagent(crew, {
        subagent_type: "Explore",
        description: "Find a helper",
        prompt: "Look for names such as bob or alice in fixtures.",
      }),
    ).toBeUndefined();
    expect(crewMemberForSubagent([], { subagent_type: "thanos" })).toBeUndefined();
  });
});

describe("crewHandoffGuardHooks", () => {
  const run = (hooks: ReturnType<typeof crewHandoffGuardHooks>, toolName: string, input: unknown) =>
    hooks[0]!.hooks[0]!(
      {
        hook_event_name: "PreToolUse",
        tool_name: toolName,
        tool_input: input,
        tool_use_id: "t1",
        session_id: "s",
        transcript_path: "",
        cwd: "/",
      } as never,
      "t1",
      { signal: new AbortController().signal },
    );

  it("denies a crew persona subagent and points at delegate_task", async () => {
    const hooks = crewHandoffGuardHooks(crew, { delegateAvailable: true });
    expect(hooks[0]!.matcher).toBe("^(Agent|Task)$");
    const result = (await run(hooks, "Agent", { subagent_type: "thanos" })) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
    };
    expect(result.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(result.hookSpecificOutput.permissionDecisionReason).toContain('"[Thanos] ');
    expect(result.hookSpecificOutput.permissionDecisionReason).toContain(
      "handoff block naming Thanos",
    );
  });

  it("tells the agent to stop when delegate_task is missing", async () => {
    const hooks = crewHandoffGuardHooks(crew, { delegateAvailable: false });
    const result = (await run(hooks, "Agent", { subagent_type: "thanos" })) as {
      hookSpecificOutput: { permissionDecisionReason: string };
    };
    expect(result.hookSpecificOutput.permissionDecisionReason).toContain("and stop");
  });

  it("allows other subagents and other tools", async () => {
    const hooks = crewHandoffGuardHooks(crew, { delegateAvailable: true });
    expect(await run(hooks, "Agent", { subagent_type: "Explore", prompt: "x" })).toEqual({});
    expect(await run(hooks, "TaskCreate", { description: "Thanos follow-up" })).toEqual({});
  });

  it("adds no hooks without a crew", () => {
    expect(crewHandoffGuardHooks([], { delegateAvailable: true })).toEqual([]);
  });
});
