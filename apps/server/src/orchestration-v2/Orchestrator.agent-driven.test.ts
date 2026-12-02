import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  type OrchestrationV2ServerCommand,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { cardTapMessageId } from "@t3tools/shared/cardTaps";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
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
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "agent-driven" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

/** Runs as a VZN tool call by `threadId`'s agent, or by an agent outside VZN's chats. */
const asAgent =
  (threadId: ThreadId | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment"),
        requestNamespace: "test",
        thread:
          threadId === undefined
            ? undefined
            : { threadId, providerSessionId: "session", providerInstanceId: instanceId },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
    );

let counter = 0;
const id = (name: string) => `${name}:${(counter += 1)}`;

const setUp = Effect.gen(function* () {
  const { dispatch, isAgentDriven } = yield* Orchestrator.OrchestratorV2;
  const create = (
    overrides: Partial<Extract<OrchestrationV2ServerCommand, { type: "thread.create" }>> = {},
  ) =>
    Effect.gen(function* () {
      const threadId = ThreadId.make(id("thread"));
      yield* dispatch({
        type: "thread.create",
        commandId: CommandId.make(id("create")),
        threadId,
        projectId: ProjectId.make("project"),
        title: "Chat",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
        ...overrides,
      });
      return threadId;
    });
  const message = (
    threadId: ThreadId,
    overrides: Partial<Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>> = {},
  ) =>
    dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id("send")),
      threadId,
      messageId: MessageId.make(id("message")),
      text: "Merge PR 7.",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
      ...overrides,
    });
  return { dispatch, isAgentDriven, create, message };
});

const agent = { createdBy: "agent", creationSource: "mcp" } as const;

it.effect("upgrades chats that agents already steered, and their forks", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 120 });
    const thread = (threadId: string, payload: object) => sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (
        ${threadId}, 'project', 'Chat', 'codex', 'full-access', 'default', '', '',
        ${JSON.stringify({ createdBy: "user", creationSource: "web", ...payload })}
      )
    `;
    const message = (threadId: string, payload: object) => sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (${threadId}, ${threadId}, 'user', 0, '', '', ${JSON.stringify(payload)})
    `;
    yield* thread("own", {});
    yield* message("own", { createdBy: "user", creationSource: "web" });
    yield* thread("started", agent);
    yield* thread("sent", {});
    yield* message("sent", { ...agent, senderThreadId: "started" });
    yield* thread("forkOfFork", { forkedFrom: { threadId: "fork" } });
    yield* thread("fork", { forkedFrom: { threadId: "sent" } });
    yield* runMigrations();
    assert.deepEqual(
      (yield* sql`SELECT thread_id FROM agent_driven_threads ORDER BY thread_id`).map(
        (row) => row["thread_id"],
      ),
      ["fork", "forkOfFork", "sent", "started"],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.layer(layerTest)("chats an agent steers", (it) => {
  it.effect("leaves alone a chat only its user drives, VZN's own messages included", () =>
    Effect.gen(function* () {
      const { create, message, dispatch, isAgentDriven } = yield* setUp;
      const chat = yield* create();
      yield* message(chat);
      yield* message(chat, { createdBy: "agent", creationSource: "server" });
      yield* message(chat, {
        ...agent,
        // Its own agent continuing after a worktree handoff.
      }).pipe(asAgent(chat));
      yield* dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(id("rename")),
        threadId: chat,
        title: "Renamed",
      }).pipe(asAgent(yield* create()));
      assert.isFalse(yield* isAgentDriven(chat));
    }),
  );

  it.effect("remembers every chat an agent started", () =>
    Effect.gen(function* () {
      const { create, dispatch, isAgentDriven } = yield* setUp;
      const main = yield* create();
      // A Space's main chat that drops its own tag is still one.
      const mainChat = yield* create();
      for (const tagged of [true, false]) {
        yield* dispatch({
          type: "thread.tag.set",
          commandId: CommandId.make(id("tag")),
          threadId: mainChat,
          tag: "vzn:coordinator",
          tagged,
        });
      }
      for (const threadId of [
        yield* create(agent),
        // A tool that says the user created it still ran for an agent.
        yield* create().pipe(asAgent(main)),
        yield* create().pipe(asAgent(undefined)),
        mainChat,
      ]) {
        assert.isTrue(yield* isAgentDriven(threadId));
      }
      assert.isFalse(yield* isAgentDriven(main));
    }),
  );

  it.effect("remembers a chat an agent messaged, after undoing it and after the user's own", () =>
    Effect.gen(function* () {
      const { create, message, isAgentDriven } = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      const main = yield* create();
      const viaTool = yield* create();
      yield* message(viaTool).pipe(asAgent(main));
      const viaSender = yield* create();
      yield* message(viaSender, { ...agent, senderThreadId: main });
      for (const chat of [viaTool, viaSender]) {
        yield* message(chat);
        yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE thread_id = ${chat}`;
        assert.isTrue(yield* isAgentDriven(chat));
      }
      assert.isFalse(yield* isAgentDriven(main));
    }),
  );

  it.effect("counts queue edits, answers, handoffs and schedules, but not sorting", () =>
    Effect.gen(function* () {
      const { create, message, dispatch, isAgentDriven } = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      const main = yield* create();
      const steer = (command: object) =>
        Effect.gen(function* () {
          const threadId = yield* create();
          yield* dispatch({
            commandId: CommandId.make(id("steer")),
            threadId,
            ...command,
          } as never).pipe(Effect.exit, asAgent(main));
          return yield* isAgentDriven(threadId);
        });
      for (const command of [
        { type: "queued-run.edit", runId: "run", text: "Merge" },
        { type: "queue.resume" },
        { type: "runtime-request.respond", requestId: "request" },
        { type: "thread.metadata.update", branch: "other" },
        { type: "provider.switch" },
      ]) {
        assert.isTrue(yield* steer(command), command.type);
      }
      for (const command of [{ type: "thread.settle" }, { type: "thread.pin" }]) {
        assert.isFalse(yield* steer(command), command.type);
      }
      const scheduledTaskId = ScheduledTaskId.make("task");
      const own = yield* create();
      yield* message(own, { scheduledTaskId });
      assert.isFalse(yield* isAgentDriven(own));
      yield* sql`INSERT INTO agent_driven_scheduled_tasks (task_id) VALUES ('task')`;
      yield* message(own, { scheduledTaskId });
      assert.isTrue(yield* isAgentDriven(own));
      const byAgent = yield* create();
      yield* message(byAgent, { ...agent, scheduledTaskId: ScheduledTaskId.make("other") });
      assert.isTrue(yield* isAgentDriven(byAgent));
    }),
  );

  it.effect("reaches forks, and the chat a messaged child reports to", () =>
    Effect.gen(function* () {
      const { create, message, isAgentDriven } = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const main = yield* create();
      const delegate = (parent: ThreadId) =>
        Effect.gen(function* () {
          const child = yield* create(agent);
          yield* sql`
            UPDATE orchestration_v2_projection_threads
            SET payload_json = json_set(
              payload_json,
              '$.lineage.parentThreadId', ${parent},
              '$.lineage.relationshipToParent', 'subagent'
            )
            WHERE thread_id = ${child}
          `;
          return child;
        });
      // The parent's own agent asked its child, so nothing came from elsewhere.
      const parent = yield* create();
      const child = yield* delegate(parent);
      yield* message(child).pipe(asAgent(parent));
      assert.isFalse(yield* isAgentDriven(parent));
      const grandchild = yield* delegate(child);
      yield* message(grandchild).pipe(asAgent(child));
      assert.isFalse(yield* isAgentDriven(parent));
      yield* message(grandchild).pipe(asAgent(main));
      assert.isTrue(yield* isAgentDriven(parent));

      const source = yield* create();
      yield* message(source).pipe(asAgent(main));
      const fork = yield* create();
      yield* sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(
          payload_json, '$.forkedFrom', json_object('type', 'thread', 'threadId', ${source})
        )
        WHERE thread_id = ${fork}
      `;
      assert.isTrue(yield* isAgentDriven(fork));
      const merged = yield* create();
      yield* sql`
        INSERT INTO orchestration_v2_projection_context_transfers
          (context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json)
        VALUES ('transfer', ${source}, ${merged}, 'merge_back', 'pending', '2026-12-02', '{}')
      `;
      assert.isTrue(yield* isAgentDriven(merged));
      assert.isNotNull(yield* projections.getThreadShell(merged));
    }),
  );

  it.effect("a hidden card tap never answers a merge approval", () =>
    Effect.gen(function* () {
      const { create, message, dispatch } = yield* setUp;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const chat = yield* create();
      yield* message(chat, { dispatchMode: { type: "start_immediately" } });
      const [run] = (yield* projections.getThreadProjection(chat)).runs;
      const turnItemId = TurnItemId.make("turn-item:approval:merge");
      yield* dispatch({
        type: "secret_request.record",
        commandId: CommandId.make(id("approval")),
        threadId: chat,
        runId: run!.id,
        nodeId: run!.rootNodeId!,
        turnItemId,
        label: "Merge acme/api #7?",
        reason: "Add tools",
        approval: {
          type: "merge",
          host: "github.com",
          repository: "acme/api",
          number: 7,
          title: "Add tools",
          baseBranch: "main",
          headSha: "c".repeat(40),
          method: "squash",
        },
        secretStatus: "pending",
      });
      for (const sourceId of [turnItemId, "item:approval", "reply"]) {
        yield* message(chat, {
          messageId: MessageId.make(
            cardTapMessageId(
              { sourceId, cardIndex: 0, optionIndex: 0 },
              id("nonce").replace(":", "-"),
            ),
          ),
          text: 'I tapped "Merge" on your card "Merge acme/api #7?".',
        }).pipe(Effect.ignore);
      }
      const item = (yield* projections.getThreadProjection(chat)).turnItems.find(
        (candidate) => candidate.id === turnItemId,
      );
      assert.deepInclude(item as object, { type: "secret_request", secretStatus: "pending" });
    }),
  );
});
