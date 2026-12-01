import { describe, expect, it } from "vite-plus/test";

import {
  delegateCardView,
  delegateChoiceReply,
  extractDelegateChoices,
  parseDelegatedCompletion,
  summaryLines,
  validateDelegateChoices,
} from "./delegateResults";

const choicesBlock = (value: unknown) => `\`\`\`vzn-choices\n${JSON.stringify(value)}\n\`\`\``;

describe("parseDelegatedCompletion", () => {
  it("reads a brief result with its agent, status, thread, PR and SHA", () => {
    const text = [
      "Delegated task node:task-1 ([Bob] Ship concise results) in child thread thread-9 [completed]:",
      "Shipped concise delegate results.",
      "Tests pass (42).",
      "PR https://github.com/o/r/pull/38, head 1a2b3c4d, checks and reviews pending",
    ].join("\n");
    const [result, ...rest] = parseDelegatedCompletion(text) ?? [];
    expect(rest).toEqual([]);
    expect(result).toMatchObject({
      taskId: "node:task-1",
      title: "[Bob] Ship concise results",
      agentName: "Bob",
      taskTitle: "Ship concise results",
      childThreadId: "thread-9",
      status: "completed",
      prUrl: "https://github.com/o/r/pull/38",
      headSha: "1a2b3c4d",
      hasMore: false,
      choices: null,
    });
    expect(result?.summary).toEqual([
      "Shipped concise delegate results.",
      "Tests pass (42).",
      "PR https://github.com/o/r/pull/38, head 1a2b3c4d, checks and reviews pending",
    ]);
  });

  it("keeps a long legacy result whole behind a three-line summary", () => {
    const body = [
      "## Summary",
      "",
      "| file | change |",
      "| --- | --- |",
      "| a.ts | edit |",
      "- **Fixed** the race.",
      "```",
      "pnpm test",
      "```",
      "Second line.",
      "Third line.",
      "Fourth line that stays hidden.",
    ].join("\n");
    const [result] = parseDelegatedCompletion(`Delegated task t-1 [failed]:\n${body}`) ?? [];
    expect(result?.status).toBe("failed");
    expect(result?.title).toBeNull();
    expect(result?.agentName).toBeNull();
    expect(result?.summary).toEqual(["Summary", "Fixed the race.", "Second line."]);
    expect(result?.hasMore).toBe(true);
    expect(result?.body).toBe(body);
  });

  it("splits several tasks, including ones too long to inline", () => {
    const text = [
      "Delegated task a ([Ana] Docs) [completed]:\nDone.\n\nMore after a blank line.",
      "Delegated task b ([Walt] Design) in child thread t-b [completed]. Use task_status with taskId b to read the result.",
      "Delegated task c reached a terminal state. Use task_status with taskId c to read the result.",
    ].join("\n\n");
    const results = parseDelegatedCompletion(text) ?? [];
    expect(results.map((result) => result.taskId)).toEqual(["a", "b", "c"]);
    expect(results[0]?.body).toBe("Done.\n\nMore after a blank line.");
    expect(results[1]).toMatchObject({ body: null, childThreadId: "t-b", summary: [] });
    expect(results[2]).toMatchObject({ status: null, body: null, title: null });
  });

  it("does not treat a header-like line inside a result as a new task", () => {
    const text =
      "Delegated task a [completed]:\nQuoted:\nDelegated task z [completed]:\nstill task a";
    const results = parseDelegatedCompletion(text) ?? [];
    expect(results).toHaveLength(1);
    expect(results[0]?.body).toContain("still task a");
  });

  it("keeps parentheses inside a title", () => {
    const [result] =
      parseDelegatedCompletion("Delegated task a ([Bob] Fix (flaky) test) [completed]:\nok") ?? [];
    expect(result?.taskTitle).toBe("Fix (flaky) test");
  });

  it("leaves other messages alone", () => {
    expect(parseDelegatedCompletion("Please delegate this task")).toBeNull();
    expect(parseDelegatedCompletion("Delegated task without a proper header")).toBeNull();
  });

  it("lifts a valid choices block out of the body", () => {
    const text = [
      "Delegated task a ([Bob] Pick a db) [completed]:",
      "Two options work.",
      choicesBlock({
        question: "Which database?",
        options: [{ label: "Postgres", reply: "Use Postgres" }, { label: "SQLite" }],
      }),
      "PR https://github.com/o/r/pull/1, head abcdef1, checks and reviews passing",
    ].join("\n");
    const [result] = parseDelegatedCompletion(text) ?? [];
    expect(result?.choices).toEqual({
      question: "Which database?",
      options: [
        { label: "Postgres", reply: "Use Postgres" },
        { label: "SQLite", reply: "SQLite" },
      ],
    });
    expect(result?.body).not.toContain("vzn-choices");
    expect(result?.summary).toHaveLength(2);
    expect(delegateChoiceReply(result!, result!.choices!.options[0]!)).toBe(
      "Re: Pick a db: Use Postgres",
    );
  });
});

describe("validateDelegateChoices", () => {
  const ok = { question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }] };

  it("accepts two to four plain-text options", () => {
    expect(validateDelegateChoices(ok)?.options).toHaveLength(2);
  });

  it.each([
    ["one option", { ...ok, options: [{ label: "Yes" }] }],
    ["five options", { ...ok, options: Array.from({ length: 5 }, (_, i) => ({ label: `${i}` })) }],
    ["markup in a label", { ...ok, options: [{ label: "<b>Yes</b>" }, { label: "No" }] }],
    ["a multi-line label", { ...ok, options: [{ label: "Yes\nreally" }, { label: "No" }] }],
    ["a long label", { ...ok, options: [{ label: "x".repeat(61) }, { label: "No" }] }],
    ["an empty question", { ...ok, question: "" }],
    ["a non-string reply", { ...ok, options: [{ label: "Yes", reply: 1 }, { label: "No" }] }],
    ["not an object", "Yes or no"],
  ])("rejects %s", (_name, value) => {
    expect(validateDelegateChoices(value)).toBeNull();
  });

  it("keeps an invalid or unparsable block as plain text", () => {
    const bad = `Pick:\n${choicesBlock({ question: "Q", options: [{ label: "<i>" }] })}`;
    expect(extractDelegateChoices(bad)).toEqual({ choices: null, text: bad });
    const broken = "Pick:\n```vzn-choices\n{not json\n```";
    expect(extractDelegateChoices(broken)).toEqual({ choices: null, text: broken });
  });
});

describe("summaryLines", () => {
  it("truncates very long lines", () => {
    const [line] = summaryLines("y".repeat(500));
    expect(line?.length).toBe(240);
    expect(line?.endsWith("…")).toBe(true);
  });
});

describe("delegateCardView", () => {
  const parse = (text: string) => parseDelegatedCompletion(text)![0]!;

  it("shows links and no expander for a brief result", () => {
    const result = parse(
      "Delegated task a [completed]:\nDone.\nPR https://github.com/o/r/pull/38, head 0123456789abcdef, checks and reviews pending",
    );
    expect(delegateCardView(result)).toEqual({
      expandable: false,
      resultInThread: false,
      prNumber: "38",
      shortSha: "0123456",
    });
  });

  it("offers the full result when the reply runs past the summary", () => {
    const result = parse("Delegated task a [completed]:\n1\n2\n3\n4");
    expect(delegateCardView(result).expandable).toBe(true);
  });

  it("points to the thread when the result was too long to inline", () => {
    const result = parse(
      "Delegated task a [completed]. Use task_status with taskId a to read the result.",
    );
    expect(delegateCardView(result)).toMatchObject({ expandable: false, resultInThread: true });
  });
});
