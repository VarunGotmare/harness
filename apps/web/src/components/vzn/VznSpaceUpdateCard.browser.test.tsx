import "~/index.css";
import { EnvironmentId, ThreadId, type SpaceThreadUpdate } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { VznSpaceUpdateCard } from "./VznSpaceUpdateCard";

const threads: ReadonlyArray<SpaceThreadUpdate> = [
  {
    threadId: ThreadId.make("done"),
    title: "Fix the login redirect",
    state: "done",
    detail: "Opened PR #12, tests pass",
  },
  {
    threadId: ThreadId.make("asks"),
    title: "Pick a logo direction",
    state: "needs_you",
    detail: "Asked a question",
  },
  { threadId: ThreadId.make("busy"), title: "Write the setup docs", state: "working" },
];

it("shows a Space update as a live status list and opens a thread beside the chat", async () => {
  const orchestrator = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("orchestrator"));
  const ctx = { threadRef: orchestrator, timestampFormat: "locale" } as unknown as Parameters<
    typeof TimelineRowCtx.Provider
  >[0]["value"];
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznSpaceUpdateCard threads={threads} />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const text = document.querySelector("[data-live-status]")?.textContent ?? "";
  expect(text).toContain("3 threads");
  expect(text).toContain("One thread needs you.");
  expect(text.indexOf("Still working")).toBeLessThan(text.indexOf("Waiting for you"));
  expect(text.indexOf("Waiting for you")).toBeLessThan(text.indexOf("Parked"));
  expect(text).toContain("Opened PR #12, tests pass");

  await screen.getByRole("button", { name: "Open Fix the login redirect" }).click();
  const panel = JSON.stringify(useRightPanelStore.getState());
  expect(panel).toContain("done");
});
