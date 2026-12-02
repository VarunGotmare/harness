import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { cardTapMessageId } from "@t3tools/shared/cardTaps";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerTest = ProviderReplayHarness.layerWithRegistry(
  { name: "card-tap" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
);

const threadId = ThreadId.make("thread:card-tap");
const send = (
  messageId: string,
  nonce: string,
  mode: "start_immediately" | "queue_after_active" = "queue_after_active",
) => ({
  type: "message.dispatch" as const,
  commandId: CommandId.make(`send:${nonce}`),
  threadId,
  messageId: MessageId.make(messageId),
  text: "tapped",
  attachments: [],
  dispatchMode: { type: mode },
  createdBy: "user" as const,
  creationSource: "web" as const,
});
const tap = (cardIndex: number, optionIndex: number, nonce: string) =>
  send(cardTapMessageId({ sourceId: "reply", cardIndex, optionIndex }, nonce), nonce);

it.layer(layerTest)("card taps", (it) => {
  it.effect("takes one tap per card, and another once it left the queue", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const runs = orchestrator
        .getThreadRecords(threadId, ["runs"])
        .pipe(Effect.map((records) => records.runs));
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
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
      yield* orchestrator.dispatch(send("message:busy", "busy", "start_immediately"));
      yield* orchestrator.dispatch(tap(0, 0, "first"));
      assert.lengthOf(yield* runs, 2);

      yield* orchestrator.dispatch(tap(0, 0, "first"));
      const refused = yield* orchestrator.dispatch(tap(0, 1, "second")).pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorDispatchError");
      assert.lengthOf(yield* runs, 2);

      // The same question on another card of the reply is its own card.
      yield* orchestrator.dispatch(tap(1, 0, "other-card"));
      assert.lengthOf(yield* runs, 3);

      const first = (yield* runs).find((run) => run.userMessageId === tap(0, 0, "first").messageId);
      yield* orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("remove"),
        threadId,
        runId: first!.id,
      });
      yield* orchestrator.dispatch(tap(0, 1, "third"));
      assert.lengthOf(yield* runs, 4);
    }),
  );
});
