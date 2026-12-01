import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { initializeI18n } from "~/i18n/initializeI18n";
import { render } from "../../../test/render";
import { TaskProgressCard } from "./TaskProgressCard";

const steps: ReadonlyArray<OrchestrationV2PlanStep> = [
  { id: "1", text: "Find the loader window", status: "completed" },
  { id: "2", text: "Make the corners transparent", status: "running" },
  { id: "3", text: "Open a PR", status: "pending" },
];

// Each test starts from the default fold; `keepStored` renders again with the choice it made.
async function renderCard(active: boolean, keepStored = false) {
  if (!keepStored) localStorage.clear();
  initializeI18n(() => {});
  const translations = await getTranslationsSnapshot("en");
  return render(
    <GTProvider locale="en" translations={translations}>
      <TaskProgressCard steps={steps} active={active} />
    </GTProvider>,
  );
}

function rows(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLLIElement>("[data-task-progress-card] li")];
}

describe("TaskProgressCard", () => {
  it("draws one row per step: done struck through, the current one highlighted", async () => {
    await using screen = await renderCard(false);
    const items = rows(screen.container);
    expect(items.map((item) => item.dataset.stepState)).toEqual(["done", "current", "pending"]);
    expect(items.map((item) => item.textContent)).toEqual([
      "Find the loader window",
      "Make the corners transparent",
      "Open a PR",
    ]);
    const doneText = items[0]!.querySelector(":scope > span:last-child")!;
    expect(doneText.className).toContain("line-through");
    expect(doneText.className).toContain("text-muted-foreground");
    expect(items[1]!.getAttribute("aria-current")).toBe("step");
    expect(items[1]!.className).toContain("bg-accent");
    const pendingText = items[2]!.querySelector(":scope > span:last-child")!;
    expect(pendingText.className).not.toContain("line-through");
    expect(screen.container.querySelector('[role="status"]')).toBeNull();
  });

  it("spins on the current step while the agent works", async () => {
    await using screen = await renderCard(true);
    const spinner = screen.container.querySelectorAll('[role="status"]');
    expect(spinner).toHaveLength(1);
    expect(rows(screen.container)[1]!.contains(spinner[0]!)).toBe(true);
  });

  it("folds to one row with the current step, and remembers that across cards", async () => {
    {
      await using screen = await renderCard(true);
      const toggle = screen.container.querySelector<HTMLButtonElement>("[data-card-toggle]")!;
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      toggle.click();
      await expect.poll(() => rows(screen.container)).toHaveLength(0);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.textContent).toContain("Make the corners transparent");
      expect(toggle.textContent).toContain("1 of 3");
    }
    await using again = await renderCard(false, true);
    expect(rows(again.container)).toHaveLength(0);
    again.container.querySelector<HTMLButtonElement>("[data-card-toggle]")!.click();
    await expect.poll(() => rows(again.container)).toHaveLength(3);
  });
});
