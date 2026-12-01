import "~/index.css";

import {
  EnvironmentId,
  type OrchestrationV2PlanStep,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { initializeI18n } from "~/i18n/initializeI18n";
import { render } from "../../../test/render";
import { progressChecklistSteps } from "./progressChecklist";
import { VznLiveActivityCard } from "./VznTestRuns";

const taskList = {
  position: 0,
  visibility: "local",
  sourceThreadId: "thread-1",
  sourceItemId: "todo-1",
  item: {
    type: "todo_list",
    status: "completed",
    steps: [
      { id: "1", text: "Find the loader window", status: "completed" },
      { id: "2", text: "Make the corners transparent", status: "running" },
      { id: "3", text: "Open a PR", status: "pending" },
    ],
  },
} as unknown as OrchestrationV2ProjectedTurnItem;

const progressLines = [
  "Tracing where the banner reads its state.",
  "Writing the server guards.",
  "Server side done; now the web side.",
];

// Each test starts from the default fold; `keepStored` renders again with the choice it made.
async function renderCard(
  props: {
    items?: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
    fallbackSteps?: ReadonlyArray<OrchestrationV2PlanStep>;
    finished?: boolean;
  },
  keepStored = false,
) {
  if (!keepStored) localStorage.clear();
  initializeI18n(() => {});
  const translations = await getTranslationsSnapshot("en");
  return render(
    <GTProvider locale="en" translations={translations}>
      <div className="w-[420px] bg-background p-3">
        <VznLiveActivityCard
          items={props.items ?? []}
          fallbackSteps={props.fallbackSteps}
          finished={props.finished ?? false}
          startedAt={null}
          environmentId={EnvironmentId.make("environment-1")}
        />
      </div>
    </GTProvider>,
  );
}

const card = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-live-activity]");
const rows = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLLIElement>("[data-live-activity] li"),
];
const open = async (container: HTMLElement) => {
  container.querySelector<HTMLButtonElement>("[data-card-toggle]")!.click();
  await expect.poll(() => rows(container).length).toBeGreaterThan(0);
};

describe("VznLiveActivityCard checklist", () => {
  it("shows the agent's own task list over the progress fallback", async () => {
    await using screen = await renderCard({
      items: [taskList],
      fallbackSteps: progressChecklistSteps(progressLines, false),
    });
    expect(card(screen.container)?.dataset.checklistSource).toBe("tasks");
    expect(screen.container.textContent).toContain("Step 2/3 · Make the corners transparent");
    await open(screen.container);
    expect(rows(screen.container).map((row) => row.dataset.stepState)).toEqual([
      "done",
      "current",
      "pending",
    ]);
    await page.screenshot({
      path: "__screenshots__/checklist-task-list.png",
      element: card(screen.container)!,
    });
  });

  it("falls back to the run's progress lines, the newest one in progress", async () => {
    await using screen = await renderCard({
      fallbackSteps: progressChecklistSteps(progressLines, false),
    });
    expect(card(screen.container)?.dataset.checklistSource).toBe("progress");
    expect(screen.container.textContent).toContain("Step 3/3 · Server side done; now the web side");
    await open(screen.container);
    expect(rows(screen.container).map((row) => row.dataset.stepState)).toEqual([
      "done",
      "done",
      "current",
    ]);
    await page.screenshot({
      path: "__screenshots__/checklist-progress-running.png",
      element: card(screen.container)!,
    });
  });

  it("keeps the finished run's checklist, every step done, and stays collapsible", async () => {
    await using screen = await renderCard({
      fallbackSteps: progressChecklistSteps(progressLines, true),
      finished: true,
    });
    expect(card(screen.container)?.dataset.liveActivity).toBe("finished");
    expect(screen.container.textContent).toContain("All 3 steps done");
    expect(screen.container.querySelector('[role="status"]')).toBeNull();
    await open(screen.container);
    expect(rows(screen.container).every((row) => row.dataset.stepState === "done")).toBe(true);
    await page.screenshot({
      path: "__screenshots__/checklist-progress-finished.png",
      element: card(screen.container)!,
    });
  });

  it("shows nothing after a run that kept no checklist", async () => {
    await using screen = await renderCard({ finished: true });
    expect(card(screen.container)).toBeNull();
  });

  it("remembers whether the card is open", async () => {
    {
      await using screen = await renderCard({
        fallbackSteps: progressChecklistSteps(progressLines, false),
      });
      expect(rows(screen.container)).toHaveLength(0);
      await open(screen.container);
    }
    await using again = await renderCard(
      { fallbackSteps: progressChecklistSteps(progressLines, true), finished: true },
      true,
    );
    expect(rows(again.container)).toHaveLength(3);
  });
});
