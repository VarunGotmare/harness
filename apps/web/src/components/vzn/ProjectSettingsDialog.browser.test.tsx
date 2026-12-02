import "~/index.css";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";

const environmentId = EnvironmentId.make("env");
const projectId = ProjectId.make("project");
const LONG = `- ${"A long rule that must be readable as a whole. ".repeat(12).trim()}`;

const { memory } = vi.hoisted(() => ({
  memory: {
    text: "",
    editLine: vi.fn(async () => true),
    forgetLine: vi.fn(async () => true),
    replace: vi.fn(async () => true),
    append: vi.fn(async () => true),
  },
}));

vi.mock(import("./ProjectMemory"), async (original) => ({
  ...(await original()),
  useProjectMemory: () => ({
    memory: memory.text,
    loaded: true,
    saving: false,
    append: memory.append,
    replace: memory.replace,
    editLine: memory.editLine,
    forgetLine: memory.forgetLine,
  }),
}));
vi.mock(import("../settings/useSettingsProjectGroups"), async (original) => ({
  ...(await original()),
  useSettingsProjectGroups: () => [
    {
      projectKey: "project",
      displayName: "Space",
      title: "Space",
      archived: false,
      memberProjects: [
        {
          environmentId: EnvironmentId.make("env"),
          id: ProjectId.make("project"),
          physicalProjectKey: "project",
          workspaceRoot: "/space",
        },
      ],
    } as never,
  ],
}));

const onClosed = vi.fn();
function Harness(props: { readonly edit: boolean }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <ProjectSettingsDialog
      environmentId={environmentId}
      projectId={projectId}
      memoryEntry={{ line: LONG, index: 1, edit: props.edit }}
      onClose={() => {
        onClosed();
        setOpen(false);
      }}
    />
  ) : null;
}

const field = () => page.getByRole("textbox", { name: "Memory line" });

it("opens on the entry in a full-size field that shows all of it", async () => {
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using _screen = await render(<Harness edit />);
  await expect.element(field()).toHaveFocus();
  await expect.element(field()).toHaveValue(LONG.slice(2));
  const element = field().element();
  expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight + 1);

  await field().fill("Short now");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect(memory.editLine).toHaveBeenCalledWith({ line: LONG, index: 1 }, "Short now");
  await expect.element(field()).not.toBeInTheDocument();
});

it("shows the whole entry marked, then edits or forgets it", async () => {
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using _screen = await render(<Harness edit={false} />);
  const row = page.getByRole("listitem").filter({ hasText: LONG.slice(2) });
  await expect.element(row).toHaveAttribute("data-memory-selected", "true");
  await row.getByRole("button", { name: "Edit" }).click();
  await expect.element(field()).toHaveValue(LONG.slice(2));
  await page.getByRole("button", { name: "Forget" }).filter({ hasText: "Forget" }).click();
  expect(memory.forgetLine).toHaveBeenCalledWith({ line: LONG, index: 1 });
});

it("asks before Escape drops unsaved text, and closes one step at a time", async () => {
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using _screen = await render(<Harness edit />);
  await field().fill("Half-written");
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect.element(field()).toHaveValue("Half-written");

  await page.getByRole("button", { name: "Close" }).click();
  expect(onClosed).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Keep editing" }).click();
  // The text survives a look at another tab.
  await page.getByRole("button", { name: "Usage" }).click();
  await page.getByRole("button", { name: "Memory", exact: true }).click();
  await expect.element(field()).toHaveValue("Half-written");

  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect.element(field()).not.toBeInTheDocument();
  expect(onClosed).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(onClosed).toHaveBeenCalledOnce();
});

it("keeps a new line across tabs and asks before closing drops it", async () => {
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using _screen = await render(<Harness edit={false} />);
  const adding = page.getByRole("textbox", { name: "New memory" });
  await adding.fill("Not saved yet");
  await page.getByRole("button", { name: "Usage" }).click();
  await page.getByRole("button", { name: "Memory", exact: true }).click();
  await expect.element(adding).toHaveValue("Not saved yet");
  await page.getByRole("button", { name: "Close" }).click();
  expect(onClosed).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect.element(adding).toHaveValue("Not saved yet");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Discard" }).click();
  expect(onClosed).toHaveBeenCalledOnce();
});

it("keeps the text but never overwrites when the entry changed underneath", async () => {
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using screen = await render(<Harness edit />);
  await field().fill("My version");
  memory.text = "- First\n- A thread rewrote it\n";
  await screen.rerender(<Harness edit key="same" />);
  await screen.rerender(<Harness edit key="same" />);
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Save as new" }).click();
  expect(memory.replace).toHaveBeenCalledWith(
    expect.stringMatching(/^- First\n- A thread rewrote it\n- /),
    memory.text,
  );
});

it("fits a phone", async () => {
  await page.viewport(375, 700);
  vi.clearAllMocks();
  memory.text = `- First\n${LONG}\n`;
  await using _screen = await render(<Harness edit />);
  await expect.element(field()).toHaveFocus();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  const box = field().element().getBoundingClientRect();
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(375);
  expect(box.height).toBeGreaterThan(120);
  await page.viewport(1280, 800);
});
