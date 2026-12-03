import { RunId, ThreadId, TurnItemId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as McpSignIn from "./McpSignIn.ts";

const threadId = ThreadId.make("thread:dismiss");
const itemId = TurnItemId.make("turn-item:dismiss");

const dismiss = (item: unknown) =>
  Effect.gen(function* () {
    const written: Array<unknown> = [];
    const service = yield* McpSignIn.McpSignIn.pipe(
      Effect.provide(
        McpSignIn.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              IdAllocator.layer,
              Layer.mock(ThreadManagementService.ThreadManagementService)({}),
              Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                getTurnItem: () => Effect.succeed(item as OrchestrationV2TurnItem),
              }),
              Layer.mock(EventSink.EventSinkV2)({
                write: ({ events }) =>
                  Effect.sync(() => {
                    for (const event of events) written.push(event.payload);
                    return [];
                  }),
              }),
            ),
          ),
        ),
      ),
    );
    const exit = yield* Effect.exit(service.dismiss({ threadId, itemId, server: "linear" }));
    return { exit, written };
  });

it.effect("hides a sign-in notice, and nothing else", () =>
  Effect.gen(function* () {
    const notice = {
      id: itemId,
      threadId,
      runId: RunId.make("run:dismiss"),
      type: "system_notice",
      mcpSignIn: { server: "linear", label: "Linear" },
    };
    const hidden = { server: "linear", label: "Linear", hidden: true };
    const { exit, written } = yield* dismiss(notice);
    assert.equal(exit._tag, "Success");
    assert.deepInclude(written[0] as object, { id: itemId, mcpSignIn: hidden });

    assert.deepEqual((yield* dismiss({ ...notice, mcpSignIn: hidden })).written, []);
    for (const other of [
      { ...notice, mcpSignIn: undefined },
      { ...notice, type: "reasoning" },
      null,
    ]) {
      const refused = yield* dismiss(other);
      assert.equal(refused.exit._tag, "Failure");
      assert.deepEqual(refused.written, []);
    }
  }),
);
