import { ProviderSessionId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "@effect/vitest";

import { staleChoiceAnswerReason } from "./Orchestrator.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const asking = RunId.make("run:asking");
const live = { type: "live", providerSessionId: ProviderSessionId.make("session:1") } as const;
const question = (responseCapability: typeof live | { readonly type: "message" }) => ({
  kind: "user_input" as const,
  createdAt: at("2026-12-01T10:00:00.000Z"),
  responseCapability,
});
const run = (
  id: string,
  status: "running" | "waiting" | "completed" | "interrupted",
  startedAt: string | null,
) => ({
  id: RunId.make(id),
  status,
  startedAt: startedAt === null ? null : at(startedAt),
});

describe("staleChoiceAnswerReason", () => {
  it("accepts an answer while the asking turn is still waiting", () => {
    expect(
      staleChoiceAnswerReason({
        request: question(live),
        askingRunId: asking,
        runs: [run("run:asking", "waiting", "2026-12-01T09:59:00.000Z")],
      }),
    ).toBeNull();
  });

  it("accepts an answer when a buffered wake started a run while the question still waits", () => {
    expect(
      staleChoiceAnswerReason({
        request: question(live),
        askingRunId: asking,
        runs: [
          run("run:asking", "waiting", "2026-12-01T09:59:00.000Z"),
          run("run:wake", "running", "2026-12-01T10:01:00.000Z"),
        ],
      }),
    ).toBeNull();
  });

  it("refuses an answer once the asking turn is over and a newer turn started", () => {
    expect(
      staleChoiceAnswerReason({
        request: question(live),
        askingRunId: asking,
        runs: [
          run("run:asking", "completed", "2026-12-01T09:59:00.000Z"),
          run("run:newer", "running", "2026-12-01T10:01:00.000Z"),
        ],
      }),
    ).toMatch(/newer turn/);
  });

  it("refuses a live answer once the asking turn ended", () => {
    expect(
      staleChoiceAnswerReason({
        request: question(live),
        askingRunId: asking,
        runs: [run("run:asking", "interrupted", "2026-12-01T09:59:00.000Z")],
      }),
    ).toMatch(/has ended/);
  });

  it("still takes a message-mode answer after its turn ended, but not after a newer turn", () => {
    const ended = [run("run:asking", "completed", "2026-12-01T09:59:00.000Z")];
    expect(
      staleChoiceAnswerReason({
        request: question({ type: "message" }),
        askingRunId: asking,
        runs: ended,
      }),
    ).toBeNull();
    expect(
      staleChoiceAnswerReason({
        request: question({ type: "message" }),
        askingRunId: asking,
        runs: [...ended, run("run:newer", "completed", "2026-12-01T10:05:00.000Z")],
      }),
    ).toMatch(/newer turn/);
  });

  it("ignores queued turns that have not started and requests that are not questions", () => {
    expect(
      staleChoiceAnswerReason({
        request: question(live),
        askingRunId: asking,
        runs: [run("run:asking", "waiting", null), run("run:queued", "running", null)],
      }),
    ).toBeNull();
    expect(
      staleChoiceAnswerReason({
        request: { ...question(live), kind: "command" as const },
        askingRunId: asking,
        runs: [run("run:asking", "interrupted", "2026-12-01T09:59:00.000Z")],
      }),
    ).toBeNull();
  });
});
