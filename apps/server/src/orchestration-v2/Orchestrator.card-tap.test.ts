import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { cardTapMessageId } from "@t3tools/shared/cardTaps";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "card-tap" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const card = (question: string) =>
  [
    "```vzn-card",
    JSON.stringify({ type: "needs_you", question, options: ["Yes", "No"] }),
    "```",
  ].join("\n");

/** A lead's thread with a running turn and a reply that asks two questions. */
const setup = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make(`thread:${name}`);
    const sourceId = `reply:${name}`;
    const now = yield* DateTime.now;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${name}`),
      threadId,
      projectId: ProjectId.make("project:card-tap"),
      title: "Lead",
      modelSelection: { instanceId, model: "gpt-5" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    const send = (
      messageId: string,
      nonce: string,
      mode: "start_immediately" | "queue_after_active" = "queue_after_active",
    ) => ({
      type: "message.dispatch" as const,
      commandId: CommandId.make(`send:${name}:${nonce}`),
      threadId,
      messageId: MessageId.make(messageId),
      text: "tapped",
      attachments: [],
      dispatchMode: { type: mode },
      createdBy: "user" as const,
      creationSource: "web" as const,
    });
    const tap = (cardIndex: number, optionIndex: number, nonce: string) =>
      send(cardTapMessageId({ sourceId, cardIndex, optionIndex }, nonce), nonce);
    yield* orchestrator.dispatch(send(`message:busy:${name}`, "busy", "start_immediately"));
    const [busy] = (yield* projections.getThreadProjection(threadId)).runs;
    const reply: OrchestrationV2TurnItem = {
      id: TurnItemId.make(`item:${sourceId}`),
      threadId,
      runId: busy!.id,
      nodeId: busy!.rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 50,
      status: "completed",
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "assistant_message",
      messageId: MessageId.make(sourceId),
      text: `${card("Merge?")}\n\n${card("Merge?")}`,
      streaming: false,
    };
    yield* projections.apply({
      id: EventId.make(`event:${sourceId}`),
      type: "turn-item.updated",
      threadId,
      runId: busy!.id,
      driver,
      occurredAt: now,
      payload: reply,
    });
    const runs = orchestrator
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.map((records) => records.runs));
    const runOf = (messageId: string) =>
      runs.pipe(Effect.map((all) => all.find((run) => run.userMessageId === messageId)!));
    const refusal = (command: Parameters<typeof orchestrator.dispatch>[0]) =>
      orchestrator.dispatch(command).pipe(
        Effect.flip,
        Effect.map((error) =>
          error._tag === "OrchestratorDispatchError" ||
          error._tag === "OrchestratorCommandRejectedError"
            ? String(error.cause)
            : error._tag,
        ),
      );
    return {
      orchestrator,
      projections,
      threadId,
      sourceId,
      now,
      busy: busy!,
      send,
      tap,
      runs,
      runOf,
      refusal,
    };
  });

it.layer(layerTest)("card taps", (it) => {
  it.effect("takes one tap per card, and another once it left the queue", () =>
    Effect.gen(function* () {
      const { orchestrator, threadId, tap, runs, runOf, refusal } = yield* setup("one");
      yield* orchestrator.dispatch(tap(0, 0, "first"));
      assert.lengthOf(yield* runs, 2);

      yield* orchestrator.dispatch(tap(0, 0, "first"));
      assert.equal(yield* refusal(tap(0, 1, "second")), "This card was already answered.");
      assert.lengthOf(yield* runs, 2);

      // The same question on another card of the reply is its own card.
      yield* orchestrator.dispatch(tap(1, 0, "other-card"));
      assert.lengthOf(yield* runs, 3);

      yield* orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("remove"),
        threadId,
        runId: (yield* runOf(tap(0, 0, "first").messageId)).id,
      });
      yield* orchestrator.dispatch(tap(0, 1, "third"));
      assert.lengthOf(yield* runs, 4);
    }),
  );

  it.effect("refuses to edit a queued tap, and moving it keeps its text", () =>
    Effect.gen(function* () {
      const { orchestrator, projections, threadId, tap, runOf, refusal } = yield* setup("edit");
      const { messageId } = tap(0, 0, "first");
      yield* orchestrator.dispatch(tap(0, 0, "first"));
      yield* orchestrator.dispatch(tap(1, 1, "later"));
      const { id: runId } = yield* runOf(messageId);
      assert.match(
        yield* refusal({
          type: "queued-run.edit",
          commandId: CommandId.make("edit:edit"),
          threadId,
          runId,
          text: "I tapped Merge on everything.",
        }),
        /cannot be edited/,
      );
      yield* orchestrator.dispatch({
        type: "queued-run.reorder",
        commandId: CommandId.make("edit:reorder"),
        threadId,
        runId,
        beforeRunId: null,
      });
      const { messages } = yield* projections.getThreadProjection(threadId);
      assert.equal(messages.find((message) => message.id === messageId)?.text, "tapped");
    }),
  );

  it.effect("keeps a card answered when its tap is steered into the running turn", () =>
    Effect.gen(function* () {
      const { orchestrator, projections, threadId, now, busy, tap, runOf, refusal } =
        yield* setup("steer");
      const { messageId } = tap(0, 0, "first");
      yield* orchestrator.dispatch(tap(0, 0, "first"));
      const queued = yield* runOf(messageId);
      // What steering writes: the queued run ends unstarted and its message joins the running turn.
      const { messages } = yield* projections.getThreadProjection(threadId);
      yield* projections.apply({
        id: EventId.make("event:steer:run"),
        type: "run.updated",
        threadId,
        runId: queued.id,
        providerInstanceId: instanceId,
        occurredAt: now,
        payload: { ...queued, status: "cancelled", queuePosition: null, completedAt: now },
      });
      yield* projections.apply({
        id: EventId.make("event:steer:message"),
        type: "message.updated",
        threadId,
        runId: busy.id,
        occurredAt: now,
        payload: { ...messages.find((message) => message.id === messageId)!, runId: busy.id },
      });
      const thread = yield* projections.getThreadProjection(threadId);
      assert.equal(thread.messages.find((message) => message.id === messageId)?.runId, busy.id);
      assert.equal((yield* runOf(messageId)).status, "cancelled");
      assert.equal(yield* refusal(tap(0, 1, "second")), "This card was already answered.");
    }),
  );

  it.effect("opens a card again when its run failed before it began, not after", () =>
    Effect.gen(function* () {
      const { orchestrator, projections, threadId, now, tap, runOf, refusal } =
        yield* setup("failed");
      const fail = Effect.fnUntraced(function* (messageId: string, startedAt: DateTime.Utc | null) {
        const run = yield* runOf(messageId);
        yield* projections.apply({
          id: EventId.make(`event:fail:${run.id}`),
          type: "run.updated",
          threadId,
          runId: run.id,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: { ...run, status: "failed", queuePosition: null, startedAt, completedAt: now },
        });
      });
      yield* orchestrator.dispatch(tap(0, 0, "first"));
      yield* fail(tap(0, 0, "first").messageId, null);
      yield* orchestrator.dispatch(tap(0, 1, "again"));
      yield* fail(tap(0, 1, "again").messageId, now);
      assert.equal(yield* refusal(tap(0, 0, "third")), "This card was already answered.");
    }),
  );

  it.effect("takes a tap only from the user, for a button a card here has", () =>
    Effect.gen(function* () {
      const { orchestrator, send, tap, runs, refusal, sourceId } = yield* setup("sender");
      const notUser = "Only the user can tap a card's button.";
      const noButton = "No card here has that button.";
      const valid = tap(0, 0, "agent");
      assert.equal(yield* refusal({ ...valid, createdBy: "agent" }), notUser);
      assert.equal(
        yield* refusal({
          ...tap(0, 0, "thread"),
          senderThreadId: ThreadId.make("thread:other"),
        }),
        notUser,
      );
      assert.equal(yield* refusal(send("card-choice:0:x:n:reply", "malformed")), notUser);
      const elsewhere = cardTapMessageId(
        { sourceId: "reply:one", cardIndex: 0, optionIndex: 0 },
        "n",
      );
      assert.equal(yield* refusal(send(elsewhere, "elsewhere")), noButton);
      assert.equal(yield* refusal(tap(2, 0, "no-card")), noButton);
      assert.equal(yield* refusal(tap(0, 2, "no-option")), noButton);
      assert.equal(
        yield* refusal(
          send(cardTapMessageId({ sourceId, cardIndex: 100, optionIndex: 0 }, "n"), "review"),
        ),
        noButton,
      );
      assert.lengthOf(yield* runs, 1);
      yield* orchestrator.dispatch(tap(0, 1, "real"));
      assert.lengthOf(yield* runs, 2);
    }),
  );

  it.effect("refuses a second tap in a fork that inherited the first", () =>
    Effect.gen(function* () {
      const { orchestrator, projections, threadId, now, busy, sourceId, send, runs } =
        yield* setup("fork");
      const forkId = ThreadId.make("thread:forked");
      const messageId = MessageId.make(
        cardTapMessageId({ sourceId, cardIndex: 0, optionIndex: 0 }, "first"),
      );
      const { turnItems } = yield* projections.getThreadProjection(threadId);
      const first = turnItems.find((item) => item.type === "user_message")!;
      // The tap as part of the finished turn the fork is taken from.
      yield* projections.apply({
        id: EventId.make("event:fork:tap"),
        type: "turn-item.updated",
        threadId,
        runId: busy.id,
        driver,
        occurredAt: now,
        payload: {
          ...first,
          type: "user_message",
          id: TurnItemId.make("item:fork:tap"),
          ordinal: 60,
          status: "completed",
          messageId,
          inputIntent: "steer",
          text: "tapped",
          createdBy: "user",
          creationSource: "web",
          attachments: [],
        } as OrchestrationV2TurnItem,
      });
      yield* projections.apply({
        id: EventId.make("event:fork:run"),
        type: "run.updated",
        threadId,
        runId: busy.id,
        providerInstanceId: instanceId,
        occurredAt: now,
        payload: { ...busy, status: "completed", startedAt: now, completedAt: now },
      });
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("fork:fork"),
        sourceThreadId: threadId,
        targetThreadId: forkId,
        sourcePoint: { type: "run", runId: busy.id },
        createdBy: "user",
        creationSource: "web",
      });
      const fork = yield* projections.getThreadProjection(forkId);
      assert.isFalse(fork.messages.some((message) => message.id === messageId));
      const again = (cardIndex: number) => ({
        ...send(
          cardTapMessageId({ sourceId, cardIndex, optionIndex: 1 }, "fork"),
          `fork-${cardIndex}`,
        ),
        threadId: forkId,
      });
      const refused = yield* orchestrator.dispatch(again(0)).pipe(Effect.flip);
      assert.ok(refused._tag === "OrchestratorDispatchError");
      assert.equal(refused.cause, "This card was already answered.");
      // Its other card is still open there.
      yield* orchestrator.dispatch(again(1));
      assert.lengthOf(yield* runs, 1);
    }),
  );
});
