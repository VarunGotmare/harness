import { EnvironmentId } from "@t3tools/contracts";
import type { SecretRequestItem } from "@t3tools/client-runtime/secret-request";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SecretRequestCard } from "./SecretRequestCard";

const answer = vi.hoisted(() => vi.fn());
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => answer) as never,
}));

const item = {
  id: "turn-item:approval:merge-1",
  threadId: "thread-1",
  type: "secret_request",
  label: "Merge acme/api #7?",
  reason: "Retry failed webhooks with a backoff",
  url: "https://github.com/acme/api/pull/7",
  secretStatus: "pending",
  approval: {
    type: "merge",
    host: "github.com",
    repository: "acme/api",
    number: 7,
    title: "Retry failed webhooks with a backoff",
    baseBranch: "main",
    headSha: "c0ffee1234567890abcdef1234567890abcdef12",
    method: "squash",
    layers: [
      { number: 6, title: "Store webhook attempts", headSha: "1a2b3c4d5e6f".padEnd(40, "0") },
      {
        number: 7,
        title: "Retry failed webhooks with a backoff",
        headSha: "c0ffee1234567890abcdef1234567890abcdef12",
      },
    ],
  },
} as unknown as SecretRequestItem;

it("shows what a merge approval allows and sends the user's click", async () => {
  answer.mockResolvedValue({ _tag: "Success" });
  await render(
    <div className="dark w-[560px] bg-background p-6 text-foreground" data-testid="card">
      <SecretRequestCard
        environmentId={EnvironmentId.make("environment-1")}
        item={item}
        visibility="local"
      />
    </div>,
  );
  const card = page.getByRole("region", { name: "Merge acme/api #7?" });
  await expect.element(card.getByText("acme/api #7", { exact: true })).toBeVisible();
  await expect
    .element(card.getByText("#6 · Store webhook attempts · 1a2b3c4", { exact: true }))
    .toBeVisible();
  await card.getByRole("button", { name: "Merge" }).click();
  await card.getByRole("button", { name: "Decline" }).click();
  expect(answer.mock.calls.map(([call]) => call.input.answer)).toEqual([
    { type: "approve" },
    { type: "decline" },
  ]);
});
