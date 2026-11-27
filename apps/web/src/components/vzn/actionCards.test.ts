import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { actionCardFor } from "./actionCards";

const command = (input: string, output: string, exitCode = 0) =>
  ({
    type: "command_execution",
    status: "completed",
    input,
    output,
    exitCode,
  }) as unknown as OrchestrationV2TurnItem;

const tool = (toolName: string, input: unknown, output: unknown) =>
  ({
    type: "dynamic_tool",
    status: "completed",
    toolName,
    input,
    output,
  }) as unknown as OrchestrationV2TurnItem;

describe("actionCardFor", () => {
  it("reads a push's branch and commit range", () => {
    expect(
      actionCardFor(
        command("git push -u origin feat/x", "   1a2b3c4..5d6e7f8  feat/x -> feat/x\n"),
      ),
    ).toEqual({ kind: "push", status: "done", branch: "feat/x", commits: "1a2b3c4..5d6e7f8" });
  });

  it("reads a created pull request's number", () => {
    expect(
      actionCardFor(
        command('gh pr create --title "Add login"', "https://github.com/me/app/pull/482\n"),
      ),
    ).toMatchObject({ kind: "pr", number: "482", title: "Add login" });
  });

  it("marks a failed Vercel deploy and keeps its last log lines", () => {
    expect(
      actionCardFor(command("vercel --prod", "Building\nError: Migrate timed out", 1)),
    ).toMatchObject({
      kind: "deploy",
      status: "failed",
      production: true,
      log: "Building\nError: Migrate timed out",
    });
  });

  it("leaves vercel housekeeping and plain commands as log rows", () => {
    expect(actionCardFor(command("vercel --version", "50.0.0"))).toBeNull();
    expect(actionCardFor(command("ls -la", ""))).toBeNull();
  });

  it("counts test results", () => {
    expect(actionCardFor(command("npx vitest run", "Tests  52 passed (52)"))).toMatchObject({
      kind: "tests",
      passed: 52,
      failed: null,
    });
  });

  it("shows a Supabase MCP migration with its SQL", () => {
    expect(
      actionCardFor(
        tool(
          "mcp__Supabase__apply_migration",
          { name: "add_users", query: "create table users();" },
          {},
        ),
      ),
    ).toEqual({
      kind: "migration",
      status: "done",
      name: "add_users",
      sql: "create table users();",
      applied: true,
    });
  });
});
