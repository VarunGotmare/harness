import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "../vzn/agents";
import { crewUsageRows, threadUsageRows } from "./usageThreads";

const env = "mac" as EnvironmentId;
const scout = toVznAgent({ name: "scout", description: "", prompt: "", color: "blue" } as never);
const totals = (threadId: string, costUsd: number, totalTokens: number, unpriced = false) => ({
  environmentId: env,
  threadId,
  costUsd,
  totalTokens,
  records: 2,
  unpricedRecords: unpriced ? 2 : 0,
  days: ["2026-08-07"],
});
const shell = (id: string, title: string, tags: string[] = []) => ({
  environmentId: env,
  id,
  title,
  source: { tags },
  lineage: { parentThreadId: null },
});

describe("usage by thread and crew", () => {
  const rows = threadUsageRows(
    [
      totals("a", 3, 100),
      totals("b", 2, 900),
      totals("c", 1, 50),
      totals("gone", 0, 10, true),
      totals("space", 4, 500),
    ],
    [
      shell("a", "Fix login", ["agent:scout"]) as never,
      shell("b", "[Scout] Read the logs") as never,
      shell("c", "Plain chat") as never,
      shell("space", "VZN", ["agent:scout", "vzn:coordinator"]) as never,
    ],
    [scout],
    "cost",
  );

  it("names each thread and its crew member", () => {
    expect(rows.map((row) => [row.title, row.agent?.name ?? null, row.costUnknown])).toEqual([
      ["Fix login", "scout", false],
      ["Read the logs", "scout", false],
      ["Plain chat", null, false],
      [null, null, true],
      ["VZN", "scout", false],
    ]);
  });

  it("marks a Space's main chat apart from its threads", () => {
    expect(rows.filter((row) => row.spaceMainChat).map((row) => row.threadId)).toEqual(["space"]);
  });

  it("totals the crew, threads without a crew member together", () => {
    expect(crewUsageRows(rows, "cost").map((row) => [row.name, row.threads, row.costUsd])).toEqual([
      ["scout", 3, 9],
      [null, 2, 1],
    ]);
    expect(crewUsageRows(rows, "tokens")[0]).toMatchObject({ name: "scout", totalTokens: 1500 });
  });
});
