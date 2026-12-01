import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import type { LeadCard } from "./leadCards";
import { VznLeadCards } from "./VznLeadCards";

const cards: ReadonlyArray<LeadCard> = [
  {
    type: "done",
    threadId: "not-in-this-project",
    result: "The loader fix is merged.",
    pr: "https://github.com/o/r/pull/57",
  },
  { type: "needs_you", question: "Delete the old domain?", options: ["Yes", "Keep it"] },
  {
    type: "stat",
    title: "Today",
    items: [
      { label: "Threads", value: "4" },
      { label: "PRs merged", value: "2" },
    ],
  },
];

it("shows a lead's cards and sends a picked option as the person", async () => {
  const onSendAppMessage = vi.fn(async (_message: string) => undefined);
  const ctx = {
    threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
    activeThreadEnvironmentId: EnvironmentId.make("env"),
    timestampFormat: "locale",
    onSendAppMessage,
    onOpenThread: vi.fn(),
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznLeadCards cards={cards} />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const text = document.querySelector("[data-lead-cards]")?.textContent ?? "";
  expect(text).toContain("The loader fix is merged.");
  expect(text).toContain("o/r#57");
  expect(text).toContain("PRs merged");

  await screen.getByRole("button", { name: "Keep it" }).click();
  expect(onSendAppMessage).toHaveBeenCalledWith("Delete the old domain? Keep it");

  await expect.element(screen.getByRole("button", { name: "Yes" })).toBeDisabled();

  // The PR is not linked to a thread in this project, so it gets no Merge or Review button,
  // and an unknown thread id gets no "Open thread" link.
  expect(document.querySelector('[data-lead-card="done"]')?.textContent).not.toContain("Merge");
  expect(document.querySelector('[data-lead-card="done"]')?.textContent).not.toContain("Review");
  expect(document.querySelector('[data-lead-card="done"] [data-reply-thread]')).toBeNull();
  expect(onSendAppMessage).toHaveBeenCalledTimes(1);
});
