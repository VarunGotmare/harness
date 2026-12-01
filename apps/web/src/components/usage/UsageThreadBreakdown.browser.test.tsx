import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { toVznAgent } from "../vzn/agents";
import { UsageThreadTable } from "./UsageThreadBreakdown";
import { crewUsageRows, type ThreadUsageRow } from "./usageThreads";

const mac = "mac" as EnvironmentId;
const scout = toVznAgent({ name: "scout", description: "", prompt: "", color: "blue" } as never);
const row = (overrides: Partial<ThreadUsageRow>): ThreadUsageRow => ({
  key: overrides.threadId ?? "t",
  environmentId: mac,
  threadId: "t",
  title: "Thread",
  agent: undefined,
  spaceMainChat: false,
  costUsd: 1,
  totalTokens: 1000,
  costUnknown: false,
  ...overrides,
});
const threads = [
  row({ threadId: "a", title: "Fix login", agent: scout, costUsd: 4, totalTokens: 9_000_000 }),
  row({ threadId: "b", title: "Plain chat", costUsd: 1 }),
  row({ threadId: "c", title: null, costUsd: 0.5 }),
];

describe("UsageThreadTable", () => {
  it("lists threads by cost and opens one", async () => {
    const onOpenThread = vi.fn();
    await using _ = await render(
      <UsageThreadTable
        view="thread"
        metric="cost"
        threads={threads}
        crew={[]}
        environmentLabels={new Map([[mac, "MacBook"]])}
        serverTooOld={false}
        figureClassName=""
        onOpenThread={onOpenThread}
      />,
    );

    await expect.element(page.getByText("Fix login")).toBeVisible();
    await expect.element(page.getByText("$4.00")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Deleted thread" })).toBeDisabled();
    await page.getByRole("button", { name: "Fix login" }).click();
    expect(onOpenThread).toHaveBeenCalledWith(threads[0]);
  });

  it("totals the crew and asks an old server to update", async () => {
    await using screen = await render(
      <UsageThreadTable
        view="crew"
        metric="cost"
        threads={threads}
        crew={crewUsageRows(threads, "cost")}
        environmentLabels={new Map()}
        serverTooOld={false}
        figureClassName=""
        onOpenThread={() => {}}
      />,
    );
    await expect.element(page.getByText("Scout")).toBeVisible();
    await expect.element(page.getByText("No crew member")).toBeVisible();
    await expect.element(page.getByText("2 threads")).toBeVisible();

    await screen.rerender(
      <UsageThreadTable
        view="thread"
        metric="cost"
        threads={[]}
        crew={[]}
        environmentLabels={new Map()}
        serverTooOld
        figureClassName=""
        onOpenThread={() => {}}
      />,
    );
    await expect
      .element(page.getByText("Update this computer's server to see usage by thread."))
      .toBeVisible();
  });
});
