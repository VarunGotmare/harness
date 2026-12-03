import { expect, it } from "vite-plus/test";

import type { ThreadFeedEntry } from "./threadActivity";
import { threadFeedHandoffs } from "./threadFeedHandoffs";

const task = {
  type: "activity-group",
  activities: [
    {
      projectedItem: {
        item: {
          type: "subagent",
          origin: "app_owned",
          runId: "run",
          title: "[Bob] Fix it",
          prompt: "Fix it",
          childThreadId: "child",
        },
      },
    },
  ],
};
const reply = {
  type: "message",
  message: { role: "assistant", runId: "run", id: "r", text: "Ok" },
};
const sent = {
  type: "sent-message",
  runId: "run",
  text: '```vzn-card\n{"type":"handoff","items":[{"agent":"bob","task":"Fix it"}]}\n```',
};
const feed = (...entries: ReadonlyArray<object>) =>
  threadFeedHandoffs(entries as unknown as ReadonlyArray<ThreadFeedEntry>);

it("adds a handoff card only when no text the agent sent has it", () => {
  expect(feed(task, reply).get("r")?.items).toEqual([
    { agent: "Bob", task: "Fix it", threadId: "child" },
  ]);
  expect(feed(task, sent, reply).size).toBe(0);
});
