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

const linkedThread = {
  environmentId: EnvironmentId.make("other"),
  threadId: ThreadId.make("linked"),
  title: "Elsewhere",
};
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
    yield* thread("remote", { delegatedFrom: linkedThread });
    yield* thread("systemSent", {});
    yield* message("systemSent", { createdBy: "system", creationSource: "server" });
    yield* thread("mergedBack", {});
    yield* sql`
      INSERT INTO orchestration_v2_projection_context_transfers
        (context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json)
      VALUES ('transfer', 'sent', 'mergedBack', 'merge_back', 'completed', '', '{}')
    `;
    const childOf = (parentThreadId: string) => ({
      ...agent,
      lineage: { parentThreadId, relationshipToParent: "subagent" },
    });
    // Its own child's message is not another agent's; a message to the child is its parent's too.
    yield* thread("parent", {});
    yield* thread("child", childOf("parent"));
    yield* message("parent", { ...agent, senderThreadId: "child" });
    yield* thread("parentOfSteered", {});
    yield* thread("steeredChild", childOf("parentOfSteered"));
    yield* message("steeredChild", { ...agent, senderThreadId: "own" });
    // A schedule an agent made before the upgrade: VZN cannot name that agent.
    yield* sql`
      INSERT INTO scheduled_tasks (
        task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json,
        model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
        created_at, updated_at, last_run_status, run_count
      ) VALUES (
        'old', 'Old', 'Merge', 1, '{}', 'project', '{}', '{}', 'full-access', 'default',
        'agent', 'mcp', '', '', 'never', 0
      )
    `;
    yield* thread("forkOfFork", { forkedFrom: { threadId: "fork" } });
    yield* thread("fork", { forkedFrom: { threadId: "sent" } });
    yield* runMigrations();
    assert.deepEqual(
      (yield* sql`SELECT thread_id FROM agent_driven_threads ORDER BY thread_id`).map(
        (row) => row["thread_id"],
      ),
      [
        "child",
        "fork",
        "forkOfFork",
        "mergedBack",
        "parentOfSteered",
        "remote",
        "sent",
        "started",
        "steeredChild",
        "systemSent",
      ],
    );
    assert.deepEqual(
      yield* sql`SELECT task_id, editor_thread_id FROM agent_driven_scheduled_tasks`,
      [{ task_id: "old", editor_thread_id: "" }],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("upgrades and writes past malformed rows, and asks in their chats", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 119 });
    // Older indexes and triggers refuse a message that is not JSON. Without them, only 121 can.
    const older = yield* sql`
      SELECT type, name FROM sqlite_master
      WHERE type IN ('index', 'trigger') AND tbl_name = 'orchestration_v2_projection_messages'
        AND sql LIKE '%payload_json%'
    `;
    for (const { type, name } of older) yield* sql.unsafe(`DROP ${String(type)} ${String(name)}`);
    const own = JSON.stringify({ createdBy: "user", creationSource: "web" });
    const thread = (threadId: string, payload: string) => sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (
        ${threadId}, 'project', 'Chat', 'codex', 'full-access', 'default', '', '', ${payload}
      )
    `;
    const message = (threadId: string, payload: string) => sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (${threadId}, ${threadId}, 'user', 0, '', '', ${payload})
    `;
    const bad = ["{broken", "", "null", "[]", "{}", '"text"', '{"createdBy":7}'];
    const write = Effect.fnUntraced(function* (prefix: string) {
      for (const [index, payload] of bad.entries()) {
        yield* thread(`${prefix}-thread-${index}`, payload);
        yield* thread(`${prefix}-message-${index}`, own);
        yield* message(`${prefix}-message-${index}`, payload);
      }
      yield* thread(`${prefix}-own`, own);
      yield* message(`${prefix}-own`, own);
      for (const later of ["later-thread", "later-message"]) {
        yield* thread(`${prefix}-${later}`, own);
        yield* message(`${prefix}-${later}`, own);
      }
      // A fork of a chat whose own row cannot be read asks too.
      yield* thread(
        `${prefix}-fork`,
        JSON.stringify({ ...JSON.parse(own), forkedFrom: { threadId: `${prefix}-thread-0` } }),
      );
      // Only a user's own messages are read.
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (${`${prefix}-reply`}, ${`${prefix}-own`}, 'assistant', 0, '', '', '{broken')
      `;
    });
    const folders = ['[{"path":"/r/web"},"plain text",7,null,[]]', '"text"', "{broken", "[{]"];
    for (const [index, json] of folders.entries()) {
      yield* sql`
        INSERT INTO projection_projects
          (project_id, title, workspace_root, scripts_json, tracked_folders_json, created_at, updated_at)
        VALUES (${`project-${index}`}, 'Space', ${`/space-${index}`}, '[]', ${json}, '', '')
      `;
    }
    yield* write("before");
    yield* runMigrations();
    yield* write("after");
    // Later writes to a row go through as well, whatever it held or holds.
    for (const prefix of ["before", "after"]) {
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = '{broken'
        WHERE thread_id = ${`${prefix}-later-thread`}`;
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json = '{broken'
        WHERE thread_id = ${`${prefix}-later-message`}`;
    }
    for (const json of folders) {
      yield* sql`UPDATE projection_projects SET tracked_folders_json = ${json}
        WHERE project_id = 'project-0'`;
    }
    const driven = new Set(
      (yield* sql`SELECT thread_id FROM agent_driven_threads`).map((row) => row["thread_id"]),
    );
    for (const prefix of ["before", "after"]) {
      for (const index of bad.keys()) {
        assert.isTrue(driven.has(`${prefix}-thread-${index}`), `${prefix} thread ${index}`);
        assert.isTrue(driven.has(`${prefix}-message-${index}`), `${prefix} message ${index}`);
      }
      for (const name of ["fork", "later-thread", "later-message"]) {
        assert.isTrue(driven.has(`${prefix}-${name}`), `${prefix} ${name}`);
      }
      assert.isFalse(driven.has(`${prefix}-own`));
    }
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* projections.recordAgentAction({
      callerThreadId: ThreadId.make("before-thread-0"),
      threadId: ThreadId.make("after-own"),
    });
    assert.isTrue(yield* projections.isAgentDriven(ThreadId.make("after-own")));
    yield* sql`
      INSERT INTO orchestration_v2_projection_context_transfers
        (context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json)
      VALUES ('transfer', 'before-thread-0', 'before-own', 'merge_back', 'pending', '', '{broken')
    `;
    assert.isTrue(yield* projections.isAgentDriven(ThreadId.make("before-own")));
  }).pipe(
    Effect.provide(
      ProjectionStore.layer.pipe(
        Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
      ),
    ),
  ),
);

it.layer(layerTest)("chats an agent steers", (it) => {
  it.effect("leaves alone a chat only its user drives, VZN's own messages included", () =>
    Effect.gen(function* () {
      const { create, message, dispatch, isAgentDriven } = yield* setUp;
      const chat = yield* create();
      yield* message(chat);
      yield* message(chat, { createdBy: "agent", creationSource: "server" });
      // A child's result, sent while the tool call that finished the child still runs.
      yield* message(chat, { createdBy: "agent", creationSource: "server" }).pipe(
        asAgent(yield* create()),
      );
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

  it.effect("leaves out only VZN's own wakes, not other messages a tool call sends", () =>
    Effect.gen(function* () {
      const { create, message, isAgentDriven } = yield* setUp;
      const other = yield* create();
      for (const [from, marked] of [
        [{ createdBy: "agent", creationSource: "server" }, false],
        [{ createdBy: "user", creationSource: "server" }, true],
        [{ createdBy: "agent", creationSource: "provider" }, true],
        [{ createdBy: "user", creationSource: "web" }, true],
      ] as const) {
        const chat = yield* create();
        yield* message(chat, from).pipe(asAgent(other));
        assert.strictEqual(yield* isAgentDriven(chat), marked, JSON.stringify(from));
      }
    }),
  );

  it.effect("keeps taking messages and transfers in a chat that is already marked", () =>
    Effect.gen(function* () {
      const { create, message, isAgentDriven } = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      const main = yield* create();
      // Marked as it starts, then messaged, as an agent's launch does.
      const launched = yield* create(agent);
      const marked = yield* create();
      for (const chat of [launched, marked]) {
        for (let sent = 0; sent < 2; sent += 1) {
          yield* message(chat, { ...agent, senderThreadId: main });
          yield* message(chat, { createdBy: "system", creationSource: "server" });
        }
        assert.isTrue(yield* isAgentDriven(chat));
      }
      // The projection saves a message again by upsert, which overrides a trigger's own conflict
      // rule. This one counts as sent by two others, so it reaches its chat twice.
      const payload = JSON.stringify({
        ...agent,
        senderThreadId: main,
        linkedSender: linkedThread,
      });
      const resaved = yield* create();
      const save = (chat: ThreadId) => sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${`resaved:${chat}`}, ${chat}, 'user', 0, '', '', ${payload})
        ON CONFLICT(message_id) DO UPDATE SET payload_json = excluded.payload_json
      `;
      for (const chat of [marked, resaved]) {
        yield* save(chat);
        yield* save(chat);
        assert.isTrue(yield* isAgentDriven(chat));
      }
      // A saved message whose chat is not marked yet, as a resave that now reaches it twice.
      const later = yield* create();
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${`resaved:${later}`}, ${later}, 'user', 0, '', '', ${JSON.stringify({ createdBy: "user", creationSource: "web" })})
      `;
      assert.isFalse(yield* isAgentDriven(later));
      yield* save(later);
      assert.isTrue(yield* isAgentDriven(later));
      // Transfers are saved the same way.
      for (const transferId of ["again-1", "again-1", "again-2"]) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_context_transfers
            (context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json)
          VALUES (${transferId}, ${launched}, ${marked}, 'merge_back', 'pending', '2026-12-02', '{}')
          ON CONFLICT(context_transfer_id) DO UPDATE SET status = excluded.status
        `;
      }
      // A sender VZN has no row for is another agent's.
      const orphaned = yield* create();
      yield* message(orphaned, { ...agent, senderThreadId: ThreadId.make("thread:missing") });
      assert.isTrue(yield* isAgentDriven(orphaned));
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
        // Each on its own, as any of them alone says an agent or a linked machine began the chat.
        yield* create({ creationSource: "mcp" }),
        yield* create({
          workflowRun: {
            environmentId: EnvironmentId.make("e"),
            runId: "run",
            workflow: "review",
            step: "fix",
          } as never,
        }),
        yield* create({ linkOrigin: { sessionId: "session", label: "Other Mac" } as never }),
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
      const viaLink = yield* create();
      yield* message(viaLink, { linkedSender: linkedThread });
      const viaSystem = yield* create();
      yield* message(viaSystem, { createdBy: "system", creationSource: "server" });
      for (const chat of [viaTool, viaSender, viaLink, viaSystem]) {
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
        { type: "thread.metadata.update", worktreePath: "/other" },
        { type: "thread.metadata.update", continuation: "other" },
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
      // Its own agent's reminder is not another agent's, even one the user never saw.
      yield* sql`INSERT INTO agent_driven_scheduled_tasks VALUES ('task', ${own})`;
      yield* message(own, { ...agent, scheduledTaskId });
      assert.isFalse(yield* isAgentDriven(own));
      // Another agent's edit counts, and its chat's own later edit does not clear it.
      yield* sql`INSERT INTO agent_driven_scheduled_tasks VALUES ('task', ${main})`;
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
      // Nor does what its own child says to it, or a reminder the child set for itself.
      yield* message(parent, { ...agent, senderThreadId: grandchild }).pipe(asAgent(grandchild));
      yield* sql`INSERT INTO agent_driven_scheduled_tasks VALUES ('reminder', ${child})`;
      yield* message(child, { ...agent, scheduledTaskId: ScheduledTaskId.make("reminder") });
      assert.isFalse(yield* isAgentDriven(parent));
      yield* message(grandchild).pipe(asAgent(main));
      assert.isTrue(yield* isAgentDriven(parent));

      // Every other way into a child reaches the chats it reports to as well.
      yield* sql`INSERT INTO agent_driven_scheduled_tasks VALUES ('edited', ${main})`;
      yield* sql`INSERT INTO agent_driven_scheduled_tasks VALUES ('outside', '')`;
      for (const into of [
        { scheduledTaskId: ScheduledTaskId.make("edited") },
        { scheduledTaskId: ScheduledTaskId.make("outside") },
        { ...agent, scheduledTaskId: ScheduledTaskId.make("unrecorded") },
        { ...agent, senderThreadId: main },
        { createdBy: "system", creationSource: "server" },
        { linkedSender: linkedThread },
      ] as const) {
        const top = yield* create();
        const middle = yield* delegate(top);
        const bottom = yield* delegate(middle);
        assert.isFalse(yield* isAgentDriven(top));
        yield* message(bottom, into);
        assert.isTrue(yield* isAgentDriven(top), JSON.stringify(into));
      }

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
      const topOfMerged = yield* create();
      const mergedChild = yield* delegate(topOfMerged);
      yield* sql`
        INSERT INTO orchestration_v2_projection_context_transfers
          (context_transfer_id, source_thread_id, target_thread_id, type, status, updated_at, payload_json)
        VALUES ('transfer-2', ${source}, ${mergedChild}, 'merge_back', 'pending', '2026-12-02', '{}')
      `;
      assert.isTrue(yield* isAgentDriven(topOfMerged));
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
