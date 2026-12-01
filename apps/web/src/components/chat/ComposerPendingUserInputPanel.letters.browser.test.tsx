import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-letters"),
  createdAt: "2026-12-01T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "host",
      header: "Host",
      question: "Where should I host it?",
      options: [
        { label: "Vercel", description: "Deploys from main" },
        { label: "Hostinger", description: "Upload to hPanel" },
      ],
      multiSelect: false,
    },
  ],
};

async function renderPanel() {
  const onToggleOption = vi.fn();
  const screen = await render(
    <>
      <button type="button" aria-label="Timeline" />
      <ComposerPendingUserInputPanel
        pendingUserInputs={[prompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={onToggleOption}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </>,
  );
  await expect.element(screen.getByText("Hostinger")).toBeVisible();
  return { screen, onToggleOption };
}

it("ignores letter keys typed while focus is outside the question card", async () => {
  const { screen, onToggleOption } = await renderPanel();
  await using _ = screen;
  screen.getByLabelText("Timeline").element().focus();

  await userEvent.keyboard("b");

  expect(onToggleOption).not.toHaveBeenCalled();
});

it("answers with a letter key while focus is inside the question card", async () => {
  const { screen, onToggleOption } = await renderPanel();
  await using _ = screen;
  screen
    .getByRole("button", { name: /Vercel/ })
    .element()
    .focus();

  await userEvent.keyboard("b");

  expect(onToggleOption.mock.calls).toEqual([["host", "Hostinger"]]);
});

it("keeps digit shortcuts working from anywhere on the page", async () => {
  const { screen, onToggleOption } = await renderPanel();
  await using _ = screen;
  screen.getByLabelText("Timeline").element().focus();

  await userEvent.keyboard("2");

  expect(onToggleOption.mock.calls).toEqual([["host", "Hostinger"]]);
});
