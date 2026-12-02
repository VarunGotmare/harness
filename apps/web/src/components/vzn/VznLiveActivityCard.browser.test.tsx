import "~/index.css";

import {
  EnvironmentId,
  type OrchestrationV2PlanStep,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { DateTime } from "effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { initializeI18n } from "~/i18n/initializeI18n";
import { render } from "../../../test/render";
import type { TurnItemSource } from "../chat/timelineRowContext";
import { progressChecklistSteps } from "./progressChecklist";
import { VznLiveActivityCard } from "./VznTestRuns";

const openLink = vi.hoisted(() => vi.fn(async (_url: string, _options?: unknown) => {}));
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => openLink }));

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

let runId = 0;
const testRun = (input: string, output: string, status = "completed") =>
  ({
    position: 0,
    visibility: "local",
    sourceThreadId: "thread-1",
    sourceItemId: `run-${++runId}`,
    item: { type: "command_execution", status, input, output, exitCode: 0 },
  }) as unknown as OrchestrationV2ProjectedTurnItem;

const serverTests = "cd apps/server && pnpm test";

const progressLines = [
  "Tracing where the banner reads its state.",
  "Writing the server guards.",
  "Server side done; now the web side.",
];

interface CardProps {
  items?: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  fallbackSteps?: ReadonlyArray<OrchestrationV2PlanStep>;
  finished?: boolean;
  completed?: boolean;
  unpinWhenDone?: boolean;
  onFocusLost?: () => void;
  source?: TurnItemSource;
  checksUrl?: string | null;
  width?: number;
}

async function cardElement(props: CardProps) {
  initializeI18n(() => {});
  const translations = await getTranslationsSnapshot("en");
  return (
    <GTProvider locale="en" translations={translations}>
      <div className="bg-background p-3" style={{ width: props.width ?? 420 }}>
        <VznLiveActivityCard
          items={props.items ?? []}
          fallbackSteps={props.fallbackSteps}
          finished={props.finished ?? false}
          completed={props.completed ?? false}
          unpinWhenDone={props.unpinWhenDone ?? false}
          onFocusLost={props.onFocusLost}
          startedAt={null}
          environmentId={EnvironmentId.make("environment-1")}
          source={props.source}
          checksUrl={props.checksUrl}
        />
      </div>
    </GTProvider>
  );
}

// Each test starts from the default fold; `keepStored` renders again with the choice it made.
async function renderCard(props: CardProps, keepStored = false) {
  if (!keepStored) localStorage.clear();
  return render(await cardElement(props));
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

describe("VznLiveActivityCard in a Space's own chat", () => {
  const list = (id: string, statuses: ReadonlyArray<string>) =>
    ({
      ...taskList,
      sourceItemId: id,
      item: {
        type: "todo_list",
        status: "completed",
        steps: statuses.map((status, index) => ({ id: `${index}`, text: `Step ${index}`, status })),
      },
    }) as unknown as OrchestrationV2ProjectedTurnItem;
  const doneList = list("todo-1", ["completed", "completed"]);

  it("is already gone on load when every step is done, however the fold was left", async () => {
    localStorage.clear();
    localStorage.setItem("vzn:card-collapsed:live-activity", "false");
    await using screen = await renderCard(
      { items: [doneList], finished: true, unpinWhenDone: true },
      true,
    );
    expect(card(screen.container)).toBeNull();
  });

  it("keeps a finished turn's card while a step is left", async () => {
    await using screen = await renderCard({
      items: [list("todo-1", ["completed", "pending"])],
      finished: true,
      unpinWhenDone: true,
    });
    expect(screen.container.textContent).toContain("1 of 2 steps done");
  });

  it.each([true, false])(
    "drops a progress fallback only if the turn completed: %s",
    async (completed) => {
      await using screen = await renderCard({
        fallbackSteps: progressChecklistSteps(progressLines, true),
        finished: true,
        completed,
        unpinWhenDone: true,
      });
      expect(card(screen.container) === null).toBe(completed);
    },
  );

  it("goes once the turn settles, hands focus on, and pins the next list", async () => {
    const onFocusLost = vi.fn();
    await using screen = await renderCard({
      items: [doneList],
      unpinWhenDone: true,
      onFocusLost,
    });
    await open(screen.container);
    const toggle = screen.container.querySelector<HTMLButtonElement>("[data-card-toggle]")!;
    toggle.focus();
    const show = async (props: CardProps) =>
      screen.rerender(await cardElement({ unpinWhenDone: true, onFocusLost, ...props }));

    // Another step of the same turn, then the turn's end.
    await show({ items: [doneList] });
    expect(card(screen.container)).not.toBeNull();
    expect(onFocusLost).not.toHaveBeenCalled();
    await show({ items: [doneList], finished: true });
    await expect.poll(() => card(screen.container)).toBeNull();
    await expect.poll(() => onFocusLost.mock.calls.length).toBe(1);

    // A later turn, such as one a background task's notification starts, with a new list.
    const next = list("todo-2", ["running", "pending"]);
    await show({ items: [next] });
    await expect.poll(() => rows(screen.container).length).toBe(2);
    await show({ items: [list("todo-2", ["completed", "completed"])], finished: true });
    await expect.poll(() => card(screen.container)).toBeNull();
    expect(onFocusLost).toHaveBeenCalledTimes(1);
  });
});

describe("VznLiveActivityCard checks", () => {
  const serverRuns = [
    testRun(serverTests, "21 passed"),
    testRun(serverTests, "0 passed | 1 failed"),
    testRun("cd apps/web && pnpm test", "8 passed"),
    testRun(serverTests, "3659 passed | 5 failed"),
    testRun(serverTests, "", "running"),
  ];
  const stepRows = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLLIElement>("[data-step-state]"),
  ];
  const suites = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLLIElement>("[data-check-suite]"),
  ];

  it("keeps test runs out of the steps, one row per suite with its newest run", async () => {
    await using screen = await renderCard({ items: [taskList, ...serverRuns] });
    await open(screen.container);
    expect(stepRows(screen.container)).toHaveLength(3);
    const checks = screen.container.querySelector<HTMLElement>("[data-checks]")!;
    expect(checks.dataset.checks).toBe("running");
    expect(checks.compareDocumentPosition(stepRows(screen.container).at(-1)!)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(
      suites(screen.container).map((row) => [row.dataset.checkSuite, row.dataset.checkRuns]),
    ).toEqual([
      ["running", "4"],
      ["done", "1"],
    ]);
    expect(suites(screen.container)[0]!.textContent).toContain("×4");
    expect(screen.container.querySelector("[data-checks-more]")).toBeNull();
    await page.screenshot({
      path: "__screenshots__/checklist-with-checks.png",
      element: card(screen.container)!,
    });
  });

  it("opens a repeated suite to its runs, newest first", async () => {
    await using screen = await renderCard({ items: [taskList, ...serverRuns.slice(0, 4)] });
    await open(screen.container);
    const server = suites(screen.container)[0]!;
    expect(server.dataset.checkSuite).toBe("failed");
    expect(server.textContent).toContain("3659 passed · 5 failed");
    server.querySelector<HTMLButtonElement>("[data-check-history-toggle]")!.click();
    await expect.poll(() => server.querySelectorAll("[data-check-run]").length).toBe(3);
    expect(
      [...server.querySelectorAll<HTMLElement>("[data-check-run]")].map((run) =>
        run.textContent?.slice(0, 5),
      ),
    ).toEqual(["Run 3", "Run 2", "Run 1"]);
  });

  it("folds the checks on their own and says how they stand", async () => {
    await using screen = await renderCard({ items: [taskList, ...serverRuns.slice(0, 4)] });
    await open(screen.container);
    screen.container.querySelector<HTMLButtonElement>("[data-checks-toggle]")!.click();
    await expect.poll(() => suites(screen.container)).toHaveLength(0);
    expect(stepRows(screen.container)).toHaveLength(3);
    expect(screen.container.querySelector("[data-checks]")?.textContent).toContain("1 failing");
  });

  it("judges the header by each row's loaded result, not the trimmed wire item", async () => {
    // The wire leaves the output out; only the loaded detail shows the failure.
    const wire = {
      type: "command_execution",
      status: "completed",
      input: serverTests,
      output: "",
      outputOmitted: true,
      exitCode: 0,
      updatedAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    };
    const projected = {
      position: 0,
      visibility: "local",
      sourceThreadId: "thread-1",
      sourceItemId: "run-omitted",
      item: wire,
    } as unknown as OrchestrationV2ProjectedTurnItem;
    const source = {
      detail: () =>
        Atom.make(
          AsyncResult.success({
            item: { ...wire, output: "40 passed | 2 failed", outputOmitted: false },
          }),
        ),
    } as unknown as TurnItemSource;
    await using screen = await renderCard({ items: [taskList, projected], source });
    await open(screen.container);
    const checks = () => screen.container.querySelector<HTMLElement>("[data-checks]")!;
    await expect.poll(() => suites(screen.container)[0]?.dataset.checkSuite).toBe("failed");
    await expect.poll(() => checks().dataset.checks).toBe("failed");
    checks().querySelector<HTMLButtonElement>("[data-checks-toggle]")!.click();
    await expect.poll(() => checks().textContent).toContain("1 failing");
  });

  it("keeps a failed one-file re-run in view until a broader run passes", async () => {
    await using screen = await renderCard({
      items: [
        taskList,
        testRun(serverTests, "20 passed"),
        testRun(`${serverTests} src/a.test.ts`, "0 passed | 1 failed"),
      ],
    });
    await open(screen.container);
    expect(suites(screen.container).map((row) => row.dataset.checkSuite)).toEqual([
      "done",
      "failed",
    ]);
    expect(suites(screen.container)[1]!.querySelector("[data-check-target]")?.textContent).toBe(
      " · a.test.ts",
    );
    expect(screen.container.querySelector<HTMLElement>("[data-checks]")?.dataset.checks).toBe(
      "failed",
    );
  });

  it("shows one row per area, narrowed re-runs behind N more", async () => {
    // The runs from the user's screenshot: many server re-runs, one web run.
    await using screen = await renderCard({
      items: [
        taskList,
        testRun(`${serverTests} src/a.test.ts`, "21 passed"),
        testRun(`${serverTests} src/b.test.ts`, "0 passed | 1 failed"),
        testRun(`${serverTests} src/b.test.ts`, "1 passed"),
        testRun(serverTests, "1353 passed | 1 failed"),
        testRun(serverTests, "3659 passed | 5 failed"),
        testRun(`${serverTests} -t "loads"`, "0 passed | 1 failed"),
        testRun(serverTests, "3664 passed"),
        testRun("cd apps/web && pnpm test", "17 passed"),
      ],
    });
    await open(screen.container);
    const checks = screen.container.querySelector<HTMLElement>("[data-checks]")!;
    expect(checks.dataset.checks).toBe("done");
    expect(suites(screen.container).map((row) => row.textContent)).toEqual([
      "Server tests3664 passed×3",
      "Web tests17 passed",
    ]);
    const more = screen.container.querySelector<HTMLButtonElement>("[data-checks-more]")!;
    expect(more.textContent).toBe("3 more");
    await page.screenshot({
      path: "__screenshots__/checks-one-row-per-area.png",
      element: card(screen.container)!,
    });
    more.click();
    await expect.poll(() => suites(screen.container)).toHaveLength(5);
    expect(
      suites(screen.container)
        .slice(2)
        .every((row) => row.dataset.checkNarrowed === ""),
    ).toBe(true);
    expect(more.textContent).toBe("Show fewer");
  });
});

describe("VznLiveActivityCard check links", () => {
  const items = [taskList, testRun(serverTests, "20 passed"), testRun(serverTests, "21 passed")];
  const checksUrl = "https://github.com/YuvrajxGarg/harness/pull/70/checks";

  it("opens the checks on GitHub from a suite's name, apart from its run history", async () => {
    openLink.mockClear();
    await using screen = await renderCard({ items, checksUrl });
    await open(screen.container);
    const row = screen.container.querySelector<HTMLElement>("[data-check-suite]")!;
    const name = row.querySelector<HTMLAnchorElement>("a[data-check-name]")!;
    expect(name.getAttribute("href")).toBe(checksUrl);
    expect(name.textContent).toBe("Server tests");
    name.click();
    await expect.poll(() => openLink.mock.calls.length).toBe(1);
    expect(openLink.mock.calls[0]![0]).toBe(checksUrl);
    expect(row.querySelector("[data-check-history]")).toBeNull();
    row.querySelector<HTMLButtonElement>("[data-check-history-toggle]")!.click();
    await expect.poll(() => row.querySelectorAll("[data-check-run]").length).toBe(2);
    expect(openLink.mock.calls.length).toBe(1);
  });

  it("leaves the name plain when no checks page is known", async () => {
    await using screen = await renderCard({ items, checksUrl: null });
    await open(screen.container);
    const name = screen.container.querySelector<HTMLElement>("[data-check-name]")!;
    expect(name.tagName).toBe("SPAN");
    expect(screen.container.querySelector("[data-check-suite] a")).toBeNull();
  });
});

describe("VznLiveActivityCard layout", () => {
  const roomyViewport = async () => {
    const { innerWidth, innerHeight } = window;
    await page.viewport(800, 900);
    return {
      [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight),
    };
  };
  const files = [
    "artifactViewerStore.test.ts",
    "ProjectContext.test.ts",
    "ProjectSettingsDialog.browser.test.tsx",
    "SpaceArtifactsStrip.browser.test.tsx",
  ];
  const longName = `${"AVeryLongUnbrokenName".repeat(6)}.test.ts`;
  const manyFiles = Array.from({ length: 30 }, (_, index) => `suite-part-${index}.test.ts`);
  const webTests = (names: ReadonlyArray<string>) =>
    `cd apps/web && pnpm test ${names.map((name) => `src/${name}`).join(" ")}`;
  const longTasks = {
    ...taskList,
    item: {
      type: "todo_list",
      status: "completed",
      steps: [
        { id: "1", text: "Tests and dev screenshots ".repeat(8), status: "running" },
        { id: "2", text: "Unbroken".repeat(30), status: "pending" },
      ],
    },
  } as unknown as OrchestrationV2ProjectedTurnItem;
  const items = [
    longTasks,
    testRun("cd packages/contracts && pnpm test", "40 passed"),
    testRun(webTests(files), "15 passed | 2 failed"),
    testRun(webTests(files), "15 passed | 1 failed"),
    testRun(webTests([longName]), "0 passed | 1 failed"),
    testRun(webTests(manyFiles), "0 passed | 3 failed"),
  ];
  const suites = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>("[data-check-suite]"),
  ];
  const suiteWith = (container: HTMLElement, text: string) =>
    suites(container).find((row) => row.textContent?.includes(text))!;
  const fileNames = (row: HTMLElement) => [
    ...row.querySelectorAll<HTMLElement>("[data-check-file]"),
  ];

  it.each([280, 340, 420, 736])("keeps every row inside a %ipx card", async (width) => {
    await using _viewport = await roomyViewport();
    await using screen = await renderCard({ items, width });
    await open(screen.container);
    for (const toggle of screen.container.querySelectorAll<HTMLButtonElement>(
      "[data-check-history-toggle]",
    )) {
      toggle.click();
    }
    await expect.poll(() => screen.container.querySelector("[data-check-history]")).not.toBeNull();
    for (const label of screen.container.querySelectorAll<HTMLElement>("[data-check-label]")) {
      // Nothing is cut off at the side, and the suite's name always shows.
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      expect(
        label.querySelector("[data-check-name]")!.getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(label.getBoundingClientRect().bottom);
    }
    const right = card(screen.container)!.getBoundingClientRect().right;
    for (const element of card(screen.container)!.querySelectorAll<HTMLElement>(
      "ol, li, section, button, [data-check-counts], [data-check-file]",
    )) {
      expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(right);
    }
    await page.screenshot({
      path: `__screenshots__/checks-width-${width}.png`,
      element: card(screen.container)!,
    });
  });

  it("wraps file names between names, under the suite text, beside the counts", async () => {
    await using _viewport = await roomyViewport();
    await using screen = await renderCard({ items, width: 560 });
    await open(screen.container);
    const row = suiteWith(screen.container, files[0]!);
    const names = fileNames(row);
    expect(names.map((name) => name.textContent)).toEqual(files);
    const tops = new Set(names.map((name) => name.getBoundingClientRect().top));
    expect(tops.size).toBeGreaterThan(1);
    // A name that fits on one line is never split.
    for (const name of names) expect(name.getBoundingClientRect().height).toBeLessThan(30);
    const suiteName = row.querySelector("[data-check-name]")!.getBoundingClientRect();
    const lastLine = names.at(-1)!.getBoundingClientRect();
    const firstOfLastLine = names.find(
      (name) => name.getBoundingClientRect().top === lastLine.top,
    )!;
    expect(firstOfLastLine.getBoundingClientRect().left).toBeCloseTo(suiteName.left, 0);
    const counts = row.querySelector("[data-check-counts]")!.getBoundingClientRect();
    expect(counts.top).toBeLessThan(suiteName.bottom);
    expect(counts.bottom).toBeGreaterThan(suiteName.top);
    for (const name of names) {
      const box = name.getBoundingClientRect();
      if (box.top < counts.bottom) expect(box.right).toBeLessThanOrEqual(counts.left);
    }
  });

  it("breaks inside a name only when it is too wide alone", async () => {
    await using _viewport = await roomyViewport();
    await using screen = await renderCard({ items, width: 420 });
    await open(screen.container);
    const row = suiteWith(screen.container, longName);
    expect(fileNames(row)[0]!.getBoundingClientRect().height).toBeGreaterThan(30);
  });

  it("holds a long list to three lines until it is opened", async () => {
    await using _viewport = await roomyViewport();
    await using screen = await renderCard({ items, width: 420 });
    await open(screen.container);
    const row = suiteWith(screen.container, manyFiles[0]!);
    const label = row.querySelector<HTMLElement>("[data-check-label]")!;
    expect(label.clientHeight).toBeLessThanOrEqual(60);
    await expect.poll(() => row.querySelector("[data-check-files-toggle]")).not.toBeNull();
    const toggle = row.querySelector<HTMLButtonElement>("[data-check-files-toggle]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    toggle.click();
    await expect.poll(() => label.scrollHeight - label.clientHeight).toBeLessThanOrEqual(1);
    expect(label.clientHeight).toBeGreaterThan(60);
    const list = row.parentElement!;
    expect(list.clientHeight).toBeLessThanOrEqual(160);
    toggle.click();
    await expect.poll(() => label.clientHeight).toBeLessThanOrEqual(60);
  });

  it("offers no toggle for a list that fits", async () => {
    await using _viewport = await roomyViewport();
    await using screen = await renderCard({
      items: [taskList, testRun(webTests(files), "15 passed")],
      width: 736,
    });
    await open(screen.container);
    const row = suiteWith(screen.container, files[0]!);
    expect(row.querySelector("[data-check-files-toggle]")).toBeNull();
    await page.screenshot({
      path: "__screenshots__/checks-wrapped-files.png",
      element: card(screen.container)!,
    });
  });

  describe("a row with a link, run history and Show more", () => {
    const busyRow = {
      items: [
        taskList,
        testRun(webTests(manyFiles), "0 passed | 3 failed"),
        testRun(webTests(manyFiles), "12 passed | 1 failed"),
      ],
      checksUrl: "https://github.com/YuvrajxGarg/harness/pull/75/checks",
    };
    const parts = async (container: HTMLElement) => {
      await open(container);
      const row = suites(container)[0]!;
      await expect.poll(() => row.querySelector("[data-check-files-toggle]")).not.toBeNull();
      return {
        row,
        label: row.querySelector<HTMLElement>("[data-check-label]")!,
        name: row.querySelector<HTMLAnchorElement>("a[data-check-name]")!,
        counts: row.querySelector<HTMLElement>("[data-check-counts]")!,
        history: row.querySelector<HTMLButtonElement>("[data-check-history-toggle]")!,
        more: row.querySelector<HTMLButtonElement>("[data-check-files-toggle]")!,
      };
    };

    it("reads and tabs in the order it shows: name, result, files, Show more", async () => {
      await using _viewport = await roomyViewport();
      await using screen = await renderCard({ ...busyRow, width: 420 });
      const { row, name, history, more } = await parts(screen.container);
      expect(row.textContent).toMatch(/^Web tests12 passed · 1 failed×2 · suite-part-0/);
      name.focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(history);
      await userEvent.tab();
      expect(document.activeElement).toBe(more);
      await userEvent.tab({ shift: true });
      await userEvent.tab({ shift: true });
      expect(document.activeElement).toBe(name);
    });

    it("works with Enter and Space", async () => {
      openLink.mockClear();
      await using _viewport = await roomyViewport();
      await using screen = await renderCard({ ...busyRow, width: 420 });
      const { row, name, history, more } = await parts(screen.container);
      for (const key of ["{Enter}", " "]) {
        more.focus();
        await userEvent.keyboard(key);
        await expect.poll(() => more.getAttribute("aria-expanded")).toBe("true");
        await userEvent.keyboard(key);
        await expect.poll(() => more.getAttribute("aria-expanded")).toBe("false");
        history.focus();
        await userEvent.keyboard(key);
        await expect.poll(() => row.querySelectorAll("[data-check-run]").length).toBe(2);
        await userEvent.keyboard(key);
        await expect.poll(() => row.querySelector("[data-check-run]")).toBeNull();
      }
      expect(openLink).not.toHaveBeenCalled();
      name.focus();
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => openLink.mock.calls.length).toBe(1);
    });

    it("says what Show more opens and for which check", async () => {
      await using _viewport = await roomyViewport();
      await using screen = await renderCard({ ...busyRow, width: 420 });
      const { label, more } = await parts(screen.container);
      expect(document.getElementById(more.getAttribute("aria-controls")!)).toBe(label);
      expect(document.getElementById(more.getAttribute("aria-describedby")!)?.textContent).toBe(
        "Web tests",
      );
    });

    it.each([280, 420])("keeps the result on the name's line when it fits: %ipx", async (width) => {
      await using _viewport = await roomyViewport();
      await using screen = await renderCard({ ...busyRow, width });
      const { label, name, counts, history, more } = await parts(screen.container);
      const box = (element: HTMLElement) => element.getBoundingClientRect();
      if (width === 280) expect(box(counts).top).toBeGreaterThanOrEqual(box(name).bottom - 4);
      else expect(box(counts).top).toBeLessThan(box(name).bottom - 4);
      expect(box(history).right).toBeLessThanOrEqual(box(label).right);
      expect(box(counts).bottom).toBeLessThanOrEqual(box(label).bottom);
      expect(box(more).top).toBeGreaterThanOrEqual(box(label).bottom);
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      await page.screenshot({
        path: `__screenshots__/checks-busy-row-${width}.png`,
        element: card(screen.container)!,
      });
    });
  });
});
