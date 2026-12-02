import { describe, expect, it } from "vite-plus/test";

import {
  cardTapFor,
  cardTapMessageId,
  cardTapText,
  isCardTapMessageId,
  parseCardTapMessageId,
  shortCardLine,
} from "./cardTaps.ts";

const tapId = (cardIndex: number, optionIndex: number, nonce = "n-1") =>
  cardTapMessageId({ sourceId: "message:reply:1", cardIndex, optionIndex }, nonce);
const user = (id: string, runId: string | null = null) => ({ id, role: "user", runId });
const run = (userMessageId: string, status: string, startedAt: string | null = "now") => ({
  id: `run:${userMessageId}`,
  userMessageId,
  status,
  startedAt,
});

const cardTapChoice = (...args: Parameters<typeof cardTapFor>) =>
  cardTapFor(...args)?.optionIndex ?? null;

describe("card taps", () => {
  it("names the card and option in the message id", () => {
    expect(parseCardTapMessageId(tapId(1, 3))).toEqual({
      sourceId: "message:reply:1",
      cardIndex: 1,
      optionIndex: 3,
    });
    for (const other of ["message:1", "card-choice:", "card-choice:x:0:n:reply"]) {
      expect(parseCardTapMessageId(other)).toBeNull();
      expect(isCardTapMessageId(other)).toBe(false);
    }
  });

  it("keeps two cards of one reply apart", () => {
    const thread = { messages: [user(tapId(1, 0))], runs: [] };
    expect(cardTapChoice(thread, "message:reply:1", 1)).toBe(0);
    expect(cardTapChoice(thread, "message:reply:1", 0)).toBeNull();
    expect(cardTapChoice(thread, "message:reply:2", 1)).toBeNull();
  });

  it("opens the card again when its tap was undone or removed from the queue", () => {
    const id = tapId(0, 1);
    const choice = (...runs: ReturnType<typeof run>[]) =>
      cardTapChoice({ messages: [user(id)], runs }, "message:reply:1", 0);
    expect(choice(run(id, "queued", null))).toBe(1);
    expect(choice(run(id, "completed"))).toBe(1);
    expect(choice(run(id, "cancelled"))).toBe(1);
    expect(choice(run(id, "cancelled", null))).toBeNull();
    expect(choice(run(id, "rolled_back"))).toBeNull();
    const other = run("message:other", "rolled_back");
    expect(
      cardTapChoice({ messages: [user(id, other.id)], runs: [other] }, "message:reply:1", 0),
    ).toBeNull();
    const retry = tapId(0, 0, "n-2");
    expect(
      cardTapChoice(
        { messages: [user(id), user(retry)], runs: [run(id, "rolled_back")] },
        "message:reply:1",
        0,
      ),
    ).toBe(0);
  });

  it("opens the card again when its run failed before it began", () => {
    const id = tapId(0, 1);
    const tap = (...runs: ReadonlyArray<ReturnType<typeof run> & { ordinal?: number }>) =>
      cardTapFor({ messages: [{ ...user(id), text: "sent" }], runs }, "message:reply:1", 0);
    expect(tap(run(id, "failed", null))).toBeNull();
    expect(tap(run(id, "interrupted", null))).toBeNull();
    const started = { ...run(id, "failed"), ordinal: 1 };
    expect(tap(started)).toMatchObject({ optionIndex: 1, text: "sent", failed: true });
    // Once the thread moved on, sending it again is the user's own message to write.
    expect(tap(started, { ...run("m", "completed"), ordinal: 2 })?.failed).toBe(false);
    expect(tap(started, { ...run("m", "cancelled", null), ordinal: 2 })?.failed).toBe(true);
    expect(tap(run(id, "completed"))?.failed).toBe(false);
  });

  it("stays answered when its tap is steered into a running turn", () => {
    const id = tapId(0, 1);
    const target = run("message:other", "running");
    const thread = {
      messages: [user(id, target.id)],
      runs: [target, run(id, "cancelled", null)],
    };
    expect(cardTapChoice(thread, "message:reply:1", 0)).toBe(1);
  });

  it("keeps quoted text inside its quotes", () => {
    expect(cardTapText({ choice: 'Yes" and\nmore', card: "Q" })).toContain(
      '"Yes\\" and\\nmore" on your card "Q"',
    );
  });

  it("makes one short line of a name", () => {
    expect(shortCardLine("add\n users\u202e ")).toBe("add users");
    expect(shortCardLine(" \n")).toBeNull();
    expect(shortCardLine("x".repeat(200))).toBe("x".repeat(79) + "…");
  });

  it("reads a tap a fork only shows as an item", () => {
    const visibleTurnItems = [{ item: { type: "user_message", messageId: tapId(0, 2) } }];
    expect(cardTapChoice({ messages: [], runs: [], visibleTurnItems }, "message:reply:1", 0)).toBe(
      2,
    );
  });

  it("tells the agent the question, the answer and the thread", () => {
    const text = cardTapText({ choice: "Merge", card: "Merge #5?", threadId: "t-1" });
    expect(text).toContain('"Merge"');
    expect(text).toContain('"Merge #5?" (thread t-1)');
    expect(text).toContain("don't acknowledge");
  });
});
