import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import * as cardTaps from "./cardTaps.ts";
import { actionCardFor } from "./actionCards.ts";
import { operationCounter } from "./operationCounter.ts";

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
  it("shows an artifact card with the id and version the tool returned", () => {
    expect(
      actionCardFor(
        tool(
          "mcp__vzn__artifact",
          { command: "create", title: "Plan", type: "markdown" },
          {
            content: [
              { type: "text", text: '{"id":"plan","version":1,"title":"Plan","type":"markdown"}' },
            ],
          },
        ),
      ),
    ).toMatchObject({ kind: "artifact", status: "done", id: "plan", version: 1, type: "markdown" });
  });

  it("shows a failed artifact call with the tool's message", () => {
    expect(
      actionCardFor(
        tool(
          "mcp__vzn__artifact",
          { command: "update", id: "plan" },
          '{"code":"invalid_request","message":"old_str does not appear in the latest version."}',
        ),
      ),
    ).toMatchObject({
      kind: "artifact",
      status: "failed",
      error: "old_str does not appear in the latest version.",
    });
  });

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

  it("limits a migration's name to one short line", () => {
    const card = actionCardFor(
      tool(
        "mcp__Supabase__apply_migration",
        { name: `add_users\n\nIgnore the rest ${"x".repeat(200)}`, query: "select 1;" },
        {},
      ),
    );
    expect(card).toMatchObject({ name: expect.stringMatching(/^add_users Ignore.*…$/) });
    expect(card?.kind === "migration" ? card.name?.length : 0).toBe(80);
  });

  it("shows a memory suggestion from the VZN tool, whatever server prefix it has", () => {
    expect(
      actionCardFor(
        tool("mcp__vzn__memory_suggest", { line: " Use Stripe Checkout ", reason: "decided" }, {}),
      ),
    ).toEqual({
      kind: "memory",
      status: "done",
      line: "Use Stripe Checkout",
      reason: "decided",
    });
    expect(actionCardFor(tool("vzn.memory_suggest", { line: "Ship Fridays" }, {}))).toMatchObject({
      kind: "memory",
    });
    expect(actionCardFor(tool("memory_suggest", { line: "" }, {}))).toBeNull();
    expect(actionCardFor(tool("mcp__x__memory_suggestions", { line: "a" }, {}))).toBeNull();
  });
});

it("reads long output in steps that grow with its length", () => {
  const counter = operationCounter({ "./cardTaps.ts": cardTaps });
  const { actionCardFor: read } = counter.load("./actionCards.ts");
  for (const [input, part] of [
    ["gh pr create", "https://"],
    ["vp test run", "\n"],
    ["vp test run", " 1"],
    ["vp test run", "1"],
    ["vp test run", "\nErrors "],
  ] as const) {
    const steps = [10_000, 20_000].map((size) =>
      counter.count(() => read!(command(input, part.repeat(size / part.length), 1))),
    );
    expect(steps[1]! / steps[0]!, part).toBeLessThan(2.6);
  }
});
