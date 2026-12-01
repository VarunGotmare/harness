import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ChoiceCard } from "./ChoiceCard";
import { ComposerBannerStack } from "./ComposerBannerStack";
import { reactionCount } from "./MessageReactions";
import { resolvedThreadBannerItems } from "./ResolvedThreadFooter";

const OPTIONS = [
  { label: "Vercel", description: "Deploy from main and add a CNAME." },
  { label: "Hostinger", description: "Upload the build to hPanel." },
];
const QUESTION = "Where should I host app.pxlvzn.in?";

describe("ChoiceCard", () => {
  it("shows lettered options and answers with the one clicked", async () => {
    const onPick = vi.fn();
    await using screen = await render(
      <div className="max-w-xl p-4">
        <ChoiceCard
          question={QUESTION}
          options={OPTIONS}
          state={{ kind: "open" }}
          onPick={onPick}
        />
      </div>,
    );
    const letters = [...document.querySelectorAll("[data-choice-letter]")].map(
      (badge) => badge.textContent,
    );
    expect(letters).toEqual(["A", "B"]);
    await expect.element(screen.getByText("Upload the build to hPanel.")).toBeVisible();
    await screen.getByRole("button", { name: /Hostinger/ }).click();
    expect(onPick).toHaveBeenCalledWith(1);
  });

  it("shrinks to the question plus the chosen option once answered", async () => {
    await using screen = await render(
      <ChoiceCard
        question={QUESTION}
        options={OPTIONS}
        state={{
          kind: "answered",
          index: 0,
          label: "Vercel",
          description: OPTIONS[0]!.description,
        }}
      />,
    );
    const card = document.querySelector("[data-choice-card='answered']");
    expect(card?.textContent).toContain(QUESTION);
    expect(card?.textContent).toContain("Vercel");
    expect(card?.textContent).not.toContain("Hostinger");
    expect(card?.querySelector("[data-choice-letter]")?.textContent).toBe("A");
    expect(card?.querySelector("[data-choice-chosen]")).not.toBeNull();
    expect(screen.getByRole("button").elements()).toHaveLength(0);
  });

  it("collapses an unanswered, expired question to a Closed line", async () => {
    await using screen = await render(
      <ChoiceCard question={QUESTION} options={OPTIONS} state={{ kind: "closed" }} />,
    );
    await expect.element(screen.getByText("Closed")).toBeVisible();
    expect(document.querySelector("[data-choice-letter]")).toBeNull();
  });

  it.each([
    ["expired", "Closed · Expired"],
    ["answered_elsewhere", "Closed · Answered elsewhere"],
  ] as const)("says why a stale offer closed (%s) and takes no clicks", async (reason, label) => {
    const onPick = vi.fn();
    await using screen = await render(
      <ChoiceCard
        question={QUESTION}
        options={OPTIONS}
        state={{ kind: "closed", reason }}
        onPick={onPick}
      />,
    );
    await expect.element(screen.getByText(label)).toBeVisible();
    expect(screen.getByRole("button").elements()).toHaveLength(0);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("resolved thread banner", () => {
  it("offers Reopen and a dismissible pull request pill", async () => {
    const onReopen = vi.fn();
    const onDismissPullRequest = vi.fn();
    await using screen = await render(
      <div className="max-w-xl p-4">
        <ComposerBannerStack
          items={resolvedThreadBannerItems({
            reopening: false,
            reopenDisabled: false,
            onReopen,
            threadRef: undefined,
            onDismissPullRequest,
            pullRequest: {
              key: "github.com/o/r#57",
              number: 57,
              url: "https://github.com/o/r/pull/57",
              branch: "claude/project-thread-ncfsa4",
              state: "merged",
            },
          })}
        />
      </div>,
    );
    await expect.element(screen.getByText("This thread is resolved.")).toBeVisible();
    await expect.element(screen.getByText("Send a message to reopen it.")).toBeVisible();
    const pill = document.querySelector("[data-resolved-pr-pill='57']");
    expect(pill?.getAttribute("href")).toBe("https://github.com/o/r/pull/57");
    expect(pill?.textContent).toContain("claude/project-thread-ncfsa4");
    await expect.element(screen.getByText("Merged")).toBeVisible();

    await screen.getByRole("button", { name: "Reopen" }).click();
    expect(onReopen).toHaveBeenCalledOnce();
    await screen.getByRole("button", { name: "Hide pull request" }).click();
    expect(onDismissPullRequest).toHaveBeenCalledOnce();
  });
});

describe("reactionCount", () => {
  it("counts one reaction as 1 and both sides as 2", () => {
    expect(reactionCount({ user: true, agent: false })).toBe(1);
    expect(reactionCount({ user: false, agent: true })).toBe(1);
    expect(reactionCount({ user: true, agent: true })).toBe(2);
  });
});
