import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { cardTapMessageId } from "./cardTaps.ts";
import { hiddenCardTapIds, isRealCardTap } from "./cardTapTargets.ts";

const fence = (name: string, body: unknown) =>
  ["```" + name, JSON.stringify(body), "```"].join("\n");
const row = (item: object, visibility = "local") => ({
  visibility,
  item: item as OrchestrationV2TurnItem,
});
const tapId = (sourceId: string, cardIndex = 0, optionIndex = 0) =>
  cardTapMessageId({ sourceId, cardIndex, optionIndex }, "n");
const tapRow = (messageId: string, createdBy = "user") =>
  row({ id: `item:${messageId}`, type: "user_message", messageId, createdBy, text: "tapped" });

const reply = row({
  id: "item:reply",
  type: "assistant_message",
  messageId: "reply",
  text: [
    fence("vzn-card", { type: "needs_you", question: "Merge?", options: ["Yes", "No"] }),
    fence("vzn-card", { type: "done", result: "Done.", pr: "https://github.com/o/r/pull/5" }),
  ].join("\n\n"),
});
const deploy = (status: string) =>
  row({
    id: "deploy",
    type: "command_execution",
    status,
    input: "vercel deploy --prod",
    output: "boom",
  });
const migration = row({
  id: "migration",
  type: "command_execution",
  status: "completed",
  input: "supabase migration new add_users",
});
const delegated = {
  id: "delegated",
  text: `Delegated task task-1 [completed]:\nPick one.\n\n${fence("vzn-choices", {
    question: "Which?",
    options: [{ label: "A" }, { label: "B" }],
  })}`,
  delegatedCompletion: { taskIds: ["task-1"] },
};
const delegatedRow = (visibility?: string) =>
  row(
    { id: "item:delegated", type: "user_message", messageId: "delegated", text: delegated.text },
    visibility,
  );

describe("card tap targets", () => {
  const hidden = (client: "web" | "phone", ...rows: ReturnType<typeof row>[]) => [
    ...hiddenCardTapIds(rows, client),
  ];

  it("hides a tap only where the client shows its choice", () => {
    const taps = {
      option: tapId("reply", 0, 1),
      merge: tapId("reply", 1),
      review: tapId("reply", 101),
      deploy: tapId("deploy"),
      migration: tapId("migration"),
      delegated: tapId("delegated"),
    };
    const rows = [reply, deploy("failed"), migration, delegatedRow()];
    for (const id of Object.values(taps)) rows.push(tapRow(id));
    expect(hidden("web", ...rows).toSorted()).toEqual(Object.values(taps).toSorted());
    expect(hidden("phone", ...rows).toSorted()).toEqual(
      [taps.option, taps.merge, taps.review].toSorted(),
    );
  });

  it("keeps a tap visible when nothing would show it", () => {
    for (const id of [
      tapId("reply", 0, 2),
      tapId("reply", 2),
      tapId("reply", 1, 1),
      tapId("reply", 100),
      tapId("elsewhere"),
      "card-choice:x:0:n:reply",
    ]) {
      expect(hidden("web", reply, tapRow(id))).toEqual([]);
    }
    expect(hidden("web", reply, tapRow(tapId("reply"), "agent"))).toEqual([]);
    expect(hidden("web", delegatedRow("inherited"), tapRow(tapId("delegated")))).toEqual([]);
  });

  it("keeps showing the choice after a deploy is no longer failed", () => {
    expect(hidden("web", deploy("completed"), tapRow(tapId("deploy")))).toEqual([tapId("deploy")]);
  });

  it("knows which buttons the cards in a thread offer", () => {
    const real = (sourceId: string, cardIndex = 0, optionIndex = 0, rows = [reply, migration]) =>
      isRealCardTap(
        { sourceId, cardIndex, optionIndex },
        { messages: [delegated], visibleTurnItems: rows },
      );
    expect(real("reply", 0, 1)).toBe(true);
    expect(real("reply", 0, 2)).toBe(false);
    expect(real("reply", 1)).toBe(true);
    expect(real("reply", 101)).toBe(true);
    expect(real("reply", 100)).toBe(false);
    expect(real("delegated", 0, 1)).toBe(true);
    expect(real("delegated", 0, 2)).toBe(false);
    expect(real("delegated", 1)).toBe(false);
    expect(real("migration")).toBe(true);
    expect(real("deploy", 0, 0, [deploy("failed")])).toBe(true);
    expect(real("deploy", 0, 0, [deploy("completed")])).toBe(false);
    expect(real("missing")).toBe(false);
  });
});

describe("the live pull request card's Review", () => {
  const fence = (card: object) => `\`\`\`vzn-card\n${JSON.stringify(card)}\n\`\`\``;
  const pr = "https://github.com/o/r/pull/7";
  const real = (text: string, cardIndex: number) =>
    isRealCardTap(
      { sourceId: "m1", cardIndex, optionIndex: 0 },
      {
        messages: [],
        visibleTurnItems: [{ item: { type: "assistant_message", messageId: "m1", text } as never }],
      },
    );
  const update = fence({ type: "update", kind: "fix", text: "Fixed it", pr });
  it("is real for a reply that names a pull request, and Merge never is", () => {
    expect(real(update, 100)).toBe(true);
    expect(real(update, 0)).toBe(false);
    expect(real(`Done.\n\nPR ${pr}, head abc1234, checks passed`, 199)).toBe(true);
    expect(real("Done.", 199)).toBe(false);
    expect(real(fence({ type: "stat", items: [{ label: "a", value: "1" }] }), 100)).toBe(false);
  });
});
