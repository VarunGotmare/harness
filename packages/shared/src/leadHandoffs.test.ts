import { describe, expect, it } from "vite-plus/test";

import { leadBlocksToMarkdown } from "./leadBlocks.ts";
import { missingHandoffCard, missingHandoffCards } from "./leadHandoffs.ts";

const task = (title: string | null, childThreadId: string | null = null, runId = "run") => ({
  runId,
  title,
  prompt: "Do the\nwork",
  childThreadId,
});
const posted = (...items: ReadonlyArray<object>) =>
  `Done.\n\n\`\`\`vzn-card\n${JSON.stringify({ type: "handoff", items })}\n\`\`\``;

describe("missingHandoffCard", () => {
  it("shows every recorded task when the agent posted no card", () => {
    expect(
      missingHandoffCard(
        [task("[Bob] Fix <b>", "t1"), task("No agent"), task(null)],
        ["Bob is on it."],
      ),
    ).toEqual({
      type: "handoff",
      items: [
        { agent: "Bob", task: "Fix ‹b›", threadId: "t1" },
        { agent: "Agent", task: "No agent" },
        { agent: "Agent", task: "Do the work" },
      ],
    });
  });

  it("repeats nothing the agent's own card covers, however it named the task", () => {
    const tasks = [task("[Bob] Fix", "t1"), task("[Bob] Test", "t2")];
    expect(
      missingHandoffCard(tasks, [
        posted({ agent: "bob", task: "x", threadId: "t2" }, { agent: "BOB", task: "y" }),
      ]),
    ).toBeNull();
    expect(
      missingHandoffCard(tasks, [posted({ agent: "bob", task: "first", threadId: "t1" })]),
    ).toEqual({ type: "handoff", items: [{ agent: "Bob", task: "Test", threadId: "t2" }] });
    // Two items for one thread don't hide a second task.
    expect(
      missingHandoffCard(tasks, [
        posted(
          { agent: "bob", task: "a", threadId: "t1" },
          { agent: "bob", task: "b", threadId: "t1" },
        ),
      ])?.items,
    ).toHaveLength(1);
    expect(missingHandoffCard(tasks, [posted({ agent: "bob", task: "only" })])?.items).toEqual([
      { agent: "Bob", task: "Test", threadId: "t2" },
    ]);
  });

  it("stays inside the card's limits", () => {
    const card = missingHandoffCard(
      Array.from({ length: 12 }, (_, i) => task(`[${"B".repeat(90)}] ${"w".repeat(300)}`, `t${i}`)),
      [],
    );
    expect(card?.items).toHaveLength(8);
    expect(card?.items[0]?.agent).toHaveLength(60);
    expect(card?.items[0]?.task).toHaveLength(160);
  });
});

it("puts each run's card on its last reply", () => {
  const reply = (messageId: string | null, runId: string, text = "Ok.") => ({
    kind: "reply" as const,
    runId,
    messageId,
    text,
  });
  const recorded = (title: string, runId: string) => ({
    kind: "task" as const,
    task: task(title, null, runId),
  });
  const cards = missingHandoffCards([
    recorded("[Bob] A", "one"),
    reply("m1", "one"),
    reply("m2", "one"),
    reply(null, "one"),
    recorded("[Bob] B", "two"),
    // The card may be in text sent mid-turn.
    reply(null, "two", posted({ agent: "bob", task: "B" })),
    reply("m3", "two"),
    recorded("[Bob] C", "silent"),
    reply("m4", "none"),
  ]);
  expect([...cards.keys()]).toEqual(["m2"]);
  expect(leadBlocksToMarkdown("Ok.", { handoff: cards.get("m2") })).toBe(
    "Ok.\n\n**Handed off**\n- Bob: A",
  );
});
