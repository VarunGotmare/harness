import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { cardTapMessageId } from "./cardTaps.ts";
import {
  delegateOfferReplaced,
  delegateTapTarget,
  hiddenCardTapIds,
  isRealCardTap,
} from "./cardTapTargets.ts";
import { leadBlocksToMarkdown } from "./leadBlocks.ts";
import { readLeadReply } from "./leadReader.ts";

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

  it("numbers repaired cards the way every client does", () => {
    const needsYou = (question: string, options: ReadonlyArray<string>) =>
      fence("vzn-card", { type: "needs_you", question, options });
    const broken =
      '```vzn-card\n{"type":"needs_you","question":"First?","options":["A","B"],}\n```';
    const unreadable = fence("vzn-card", { type: "party", note: "Not a card" });
    const last = fence("vzn-card", {
      type: "needs_you",
      question: "Last?",
      options: ["1", "2", "3", "4", "5"],
    });
    const text = [broken, unreadable, needsYou("Middle?", ["Yes", "No"]), last].join("\n\n");
    const drawn = readLeadReply(text).parts.flatMap((part) =>
      part.kind === "card" && part.card.type === "needs_you" ? [part.card.options] : [],
    );
    expect(drawn).toEqual([
      ["A", "B"],
      ["Yes", "No"],
      ["1", "2", "3", "4"],
    ]);
    const item = row({ id: "i", type: "assistant_message", messageId: "reply", text });
    const real = (cardIndex: number, optionIndex: number) =>
      isRealCardTap(
        { sourceId: "reply", cardIndex, optionIndex },
        { messages: [], visibleTurnItems: [item] },
      );
    drawn.forEach((options, card) => {
      expect(options.map((_, option) => real(card, option))).toEqual(options.map(() => true));
      expect(real(card, options.length)).toBe(false);
      expect(hidden("web", item, tapRow(tapId("reply", card, 1)))).toHaveLength(1);
    });
    expect(real(3, 0)).toBe(false);
    for (const [card, chosen] of [
      [0, "B"],
      [1, "No"],
      [2, "2"],
    ] as const) {
      const shown = leadBlocksToMarkdown(text, { choices: new Map([[card, 1]]) });
      expect(shown.match(/You chose: .*/g)).toEqual([`You chose: ${chosen}`]);
    }
  });

  it("takes a tap on a card in text sent mid-turn, whose choice only the web shows", () => {
    const sent = row({
      id: "sent",
      type: "dynamic_tool",
      status: "completed",
      toolName: "mcp__t3-code__send_to_user",
      output: {
        content: [],
        structuredContent: { sentMessage: (reply.item as { text: string }).text },
      },
    });
    const tap = { sourceId: "sent", cardIndex: 0, optionIndex: 1 };
    expect(isRealCardTap(tap, { messages: [], visibleTurnItems: [sent] })).toBe(true);
    expect(
      isRealCardTap({ ...tap, optionIndex: 2 }, { messages: [], visibleTurnItems: [sent] }),
    ).toBe(false);
    expect(hidden("web", sent, tapRow(tapId("sent", 0, 1)))).toHaveLength(1);
    expect(hidden("phone", sent, tapRow(tapId("sent", 0, 1)))).toHaveLength(0);
  });

  it("knows when a newer offer replaced a delegate's", () => {
    const newer = { ...delegated, id: "newer" };
    const plain = { id: "plain", text: delegated.text };
    expect(delegateOfferReplaced("delegated", [delegated, plain])).toBe(false);
    expect(delegateOfferReplaced("delegated", [delegated, plain, newer])).toBe(true);
    expect(delegateOfferReplaced("newer", [delegated, newer])).toBe(false);
    expect(
      delegateTapTarget(
        { sourceId: "delegated", cardIndex: 0, optionIndex: 0 },
        {
          messages: [delegated],
          visibleTurnItems: [],
          subagents: [{ id: "task-1", title: null, childThreadId: "child", status: "completed" }],
        },
      ),
    ).toEqual({ messageId: "delegated", childThreadId: "child" });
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
  const card = (body: object) => `\`\`\`vzn-card\n${JSON.stringify(body)}\n\`\`\``;
  const pr = "https://github.com/o/r/pull/7";
  const update = (text: string, more: object = { pr }) =>
    card({ type: "update", kind: "fix", text, ...more });
  const real = (texts: ReadonlyArray<string>, at: number, cardIndex: number, optionIndex = 0) =>
    isRealCardTap(
      { sourceId: `m${at}`, cardIndex, optionIndex },
      {
        messages: [],
        visibleTurnItems: texts.map((text, index) => ({
          item: { type: "assistant_message", messageId: `m${index}`, text } as never,
        })),
      },
    );

  it("is real only where the newest words about that pull request are", () => {
    const texts = [update("Opened"), "Hello.", update("Fixed")];
    expect(real(texts, 2, 100)).toBe(true);
    expect(real(texts, 0, 100)).toBe(false);
    expect(real(texts, 1, 100)).toBe(false);
    expect(real([update("Opened"), update("Other", { pr: `${pr}7` })], 0, 100)).toBe(true);
    expect(real([update("One"), `Done.\n\nPR ${pr}, head abc1234, checks passed`], 1, 199)).toBe(
      true,
    );
    expect(real([update("One"), `Done.\n\nPR ${pr}, head abc1234, checks passed`], 0, 100)).toBe(
      false,
    );
  });

  it("is not real without a pull request, at another place, or for any other button", () => {
    expect(real([update("No link", {})], 0, 100)).toBe(false);
    expect(real([update("Bad link", { pr: "https://evil.com/o/r/pull/7" })], 0, 100)).toBe(false);
    expect(real([`${update("One")}\n\n${update("Two")}`], 0, 100)).toBe(false);
    expect(real([`${update("One")}\n\n${update("Two")}`], 0, 101)).toBe(true);
    // Merge is never a button of the live card.
    expect(real([update("One")], 0, 0)).toBe(false);
    expect(real([update("One")], 0, 100, 1)).toBe(false);
    expect(real(["Done."], 0, 199)).toBe(false);
    expect(real([card({ type: "stat", items: [{ label: "a", value: "1" }] })], 0, 100)).toBe(false);
    expect(real([`> ${update("Quoted").replaceAll("\n", "\n> ")}`], 0, 100)).toBe(false);
  });

  it("stays an ordinary message on a phone, which draws no such button", () => {
    const tap = cardTapMessageId({ sourceId: "m1", cardIndex: 100, optionIndex: 0 }, "n");
    const rows = [
      row({ type: "assistant_message", messageId: "m1", text: update("One") }),
      row({ type: "user_message", messageId: tap, createdBy: "user", text: "x" }),
    ];
    expect([...hiddenCardTapIds(rows, "phone")]).toEqual([]);
    expect([...hiddenCardTapIds(rows, "web")]).toEqual([tap]);
  });
});
