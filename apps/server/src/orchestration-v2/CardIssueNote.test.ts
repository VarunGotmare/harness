import { RunId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { cardIssueNote, cardIssueSource } from "./CardIssueNote.ts";

const reply = (text: string, streaming = false) =>
  ({ type: "assistant_message", text, streaming }) as unknown as OrchestrationV2TurnItem;
const card = (json: string) => `Ok.\n\n\`\`\`vzn-card\n${json}\n\`\`\``;

describe("cardIssueNote", () => {
  it("says nothing for good cards, plain replies or replies still being written", () => {
    expect(cardIssueNote([])).toBe("");
    expect(cardIssueNote([reply("Hello {")])).toBe("");
    expect(cardIssueNote([reply(card('{"type":"done","result":"Fixed"}'))])).toBe("");
    expect(cardIssueNote([reply(card("{"), true)])).toBe("");
  });

  it("reads cards in text sent to the user mid-turn", () => {
    const sent = (toolName: string, status = "completed") =>
      ({
        type: "dynamic_tool",
        status,
        toolName,
        output: { content: [], structuredContent: { sentMessage: card('{"type":"stat"}') } },
      }) as unknown as OrchestrationV2TurnItem;
    expect(cardIssueNote([sent("mcp__t3-code__send_to_user")])).toContain("stat");
    expect(cardIssueNote([sent("mcp__t3-code__send_to_user", "running")])).toBe("");
    expect(cardIssueNote([sent("mcp__t3-code__t3_thread_send")])).toBe("");
  });

  it("says nothing about a card quoted from someone else", () => {
    expect(cardIssueNote([reply('> ```vzn-card\n> {"type":"stat"}\n> ```')])).toBe("");
  });

  it("names the rules a reply broke, never its words, and stays short", () => {
    const note = cardIssueNote([
      reply(card('{"type":"done","result":"secret words","pr":"https://evil.example/"}')),
      reply(card(`{"type":"nope","x":"more secret words"}`)),
    ]);
    expect(note).toContain("pull request");
    expect(note).not.toMatch(/secret|evil|nope/);
    const long = cardIssueNote([
      reply(
        Array.from({ length: 5 }, (_, i) =>
          card(
            `{"type":"review","reviewer":"${"r".repeat(99)}","verdict":"v${i}","summary":"","a${i}":1}`,
          ),
        ).join("\n\n"),
      ),
      reply(card('{"type":"stat","items":[]}')),
      reply(card('{"type":"needs_you","question":"Q","options":["a","b","c","d","e"]}')),
      reply(card("[")),
    ]);
    expect(long.split("\n").length).toBeLessThanOrEqual(8);
    expect(long.length).toBeLessThan(1_500);
  });
});

describe("cardIssueSource", () => {
  const at = (seconds: number) => DateTime.makeUnsafe(seconds * 1000);
  const run = (ordinal: number, extra: object = {}) =>
    ({
      id: RunId.make(`r${ordinal}`),
      ordinal,
      completedAt: at(ordinal),
      startedAt: at(ordinal),
      userMessageId: `m${ordinal}`,
      providerThreadId: "p",
      status: "completed",
      ...extra,
    }) as never;
  const current = (extra: object = {}) =>
    run(9, { completedAt: null, startedAt: null, status: "starting", ...extra });
  const none = () => new Set<string>();

  it("is only the run right before, on the same provider thread", () => {
    expect(
      cardIssueSource(
        current(),
        [],
        [run(1), run(2), run(3, { providerThreadId: "other" }), run(4, { status: "rolled_back" })],
        none,
      ),
    ).toBe("r2");
    expect(cardIssueSource(current(), [], [], none)).toBeUndefined();
  });

  it("adds no note to a resume, a compaction or a second attempt", () => {
    const runs = [run(1)];
    for (const extra of [
      { restartContinuationOfRunId: "r1" },
      { manualContinuationOfRunId: "r1" },
      { providerThreadId: null },
    ]) {
      expect(cardIssueSource(current(extra), [], runs, none)).toBeUndefined();
    }
    expect(cardIssueSource(current(), [], runs, () => new Set(["m9"]))).toBeUndefined();
    expect(
      cardIssueSource(current(), [{ runId: "r9" }, { runId: "r9" }], runs, none),
    ).toBeUndefined();
  });
});
