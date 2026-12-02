import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { LeadCard } from "@t3tools/shared/leadCards";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useArtifactViewerStore } from "../../artifactViewerStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { VznLeadCards } from "./VznLeadCards";

vi.mock("../../assets/assetUrls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../assets/assetUrls")>()),
  useAssetUrlState: (_environmentId: unknown, resource: { readonly path?: string } | null) => ({
    _tag: resource?.path?.startsWith("slow") ? "Loading" : "Failure",
  }),
}));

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

function leadCtx() {
  return {
    threadRef: scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("lead")),
    activeThreadEnvironmentId: EnvironmentId.make("env"),
    timestampFormat: "locale",
    onSendAppMessage: vi.fn(),
    onOpenThread: vi.fn(),
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
}

it("opens an HTML report in the artifact viewer and Markdown in the files viewer", async () => {
  const openFile = vi.fn();
  const original = useRightPanelStore.getState().openFile;
  useRightPanelStore.setState({ openFile });
  useArtifactViewerStore.getState().close();
  const ctx = leadCtx();
  await using screen = await render(
    <TimelineRowCtx.Provider value={ctx}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          cards={[
            {
              type: "report",
              title: "Security audit",
              summary: "Two medium issues, no blockers.",
              path: "./reports/audit.html",
            },
            {
              type: "report",
              title: "Release notes",
              summary: "What changed in 0.5.9.",
              path: "reports/notes.md",
            },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  try {
    await screen.getByRole("button", { name: "Open report Security audit" }).click();
    expect(useArtifactViewerStore.getState().item).toEqual({
      kind: "page",
      threadRef: ctx.threadRef,
      path: "reports/audit.html",
      name: "audit.html",
    });
    await screen.getByRole("button", { name: "Open report Release notes" }).click();
    expect(openFile).toHaveBeenCalledWith(ctx.threadRef, "reports/notes.md");
  } finally {
    useArtifactViewerStore.getState().close();
    useRightPanelStore.setState({ openFile: original });
  }
});

it("keeps a report outside the project as plain text", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[{ type: "report", title: "Notes", summary: "Elsewhere.", path: "/etc/notes.md" }]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByText("Notes: Elsewhere. (/etc/notes.md)")).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("shows a done card's GitHub link by name and opens it through the shell", async () => {
  const release = "https://github.com/YuvrajxGarg/vzn/releases/tag/v0.5.11";
  const run = "https://github.com/o/r/actions/runs/46712345678";
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          cards={[
            { type: "done", result: "v0.5.11 is out.", link: release },
            { type: "needs_you", question: "Rerun it?", options: ["Yes"], link: run },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  try {
    const done = document.querySelector('[data-lead-card="done"]');
    expect(done?.textContent).toContain("v0.5.11 is out.");
    expect(done?.textContent).toContain("Release v0.5.11");
    expect(done?.textContent).toContain("YuvrajxGarg/vzn");
    // No pull request, so no PR row and no Merge or Review button.
    expect(done?.textContent).not.toContain("Merge");
    expect(document.querySelector('[data-lead-card="needs_you"]')?.textContent).toContain(
      "Run 46712345678",
    );

    await screen.getByRole("link", { name: /Release v0\.5\.11/ }).click();
    expect(opened).toHaveBeenCalledWith(release, "_blank", "noopener,noreferrer");
    expect(opened).toHaveBeenCalledTimes(1);
  } finally {
    opened.mockRestore();
  }
});

it("shows an agent's review as its own word, with no merge button", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <div className="max-w-xl p-4">
        <VznLeadCards
          cards={[
            {
              type: "review",
              threadId: "not-in-this-project",
              reviewer: "thanos",
              verdict: "approve",
              summary: "Safe to ship.",
              high: 0,
              medium: 1,
              low: 3,
              pr: "https://github.com/o/r/pull/7",
            },
          ]}
        />
      </div>
    </TimelineRowCtx.Provider>,
  );
  const card = document.querySelector('[data-lead-card="review"]');
  expect(card?.textContent).toContain("Agent review, not a GitHub approval");
  expect(card?.textContent).toContain("Looks good");
  expect(card?.textContent).toContain("0 high · 1 medium · 3 low");
  await expect.element(screen.getByRole("link", { name: /Pull request #7/ })).toBeVisible();
  // Neither a merge or review action, nor a link to a thread outside this project.
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("never shows a review with a high finding in green", async () => {
  const review = { type: "review", reviewer: "a", summary: "s", verdict: "approve" } as const;
  await using _screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[
          { ...review, high: 1 },
          { ...review, high: 0 },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  const badges = [...document.querySelectorAll('[data-lead-card="review"] [data-slot="badge"]')];
  expect(badges.map((badge) => badge.className.includes("success"))).toEqual([false, true]);
});

it("folds a release's changes", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[
          {
            type: "release",
            version: "0.5.12",
            state: "draft",
            summary: "Ready to check.",
            changes: ["One", "Two", "Three", "Four"],
            link: "https://github.com/o/r/releases/tag/v0.5.12",
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByText("Draft")).toBeVisible();
  await expect.element(screen.getByText("Reported by the agent")).toBeVisible();
  expect(document.querySelectorAll('[data-lead-card="release"] li')).toHaveLength(2);
  await screen.getByRole("button", { name: "Show all 4 changes" }).click();
  await expect.element(screen.getByText("Four")).toBeVisible();
  await screen.getByRole("button", { name: "Show fewer changes" }).click();
  expect(document.querySelectorAll('[data-lead-card="release"] li')).toHaveLength(2);
});

it("tells a screenshot still loading from one that is not available", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[
          {
            type: "screenshots",
            items: [
              { label: "Home", path: "slow.png" },
              { label: "Settings", path: "gone.png" },
            ],
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByRole("img", { name: "Loading Home" })).toBeVisible();
  await expect
    .element(screen.getByRole("img", { name: "Settings is not available" }))
    .toBeVisible();
  expect(document.querySelectorAll("[data-screenshot-missing]")).toHaveLength(1);
});

it("shows a quiet placeholder for screenshots the server will not serve", async () => {
  await using screen = await render(
    <TimelineRowCtx.Provider value={leadCtx()}>
      <VznLeadCards
        cards={[
          {
            type: "screenshots",
            items: [
              { label: "After", path: "y.png" },
              { label: "Before", path: "x.png" },
            ],
          },
        ]}
      />
    </TimelineRowCtx.Provider>,
  );
  await expect.element(screen.getByRole("img", { name: "Before is not available" })).toBeVisible();
  expect(document.querySelector("[data-screenshots-compare]")).not.toBeNull();
  expect(
    [...document.querySelectorAll("figcaption")].map((caption) => caption.textContent),
  ).toEqual(["Before", "After"]);
  expect(document.querySelectorAll("img")).toHaveLength(0);
});
