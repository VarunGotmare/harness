import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Chats an agent started, messaged or otherwise steered, so a merge there asks the user first.
 * Rows are only ever added: undoing a message, removing a tag or forking away keeps the chat here.
 * The triggers see every way a row can arise, whichever command wrote it. `recordAgentAction`
 * adds what they cannot see: who called the tool.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_driven_threads (thread_id TEXT PRIMARY KEY)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_driven_scheduled_tasks (task_id TEXT PRIMARY KEY)
  `;

  const startedByAgent = (payload: string) => `(
    json_extract(${payload}, '$.createdBy') = 'agent'
    OR json_extract(${payload}, '$.creationSource') = 'mcp'
    OR json_extract(${payload}, '$.linkOrigin') IS NOT NULL
    OR json_extract(${payload}, '$.delegatedFrom') IS NOT NULL
    OR json_extract(${payload}, '$.workflowRun') IS NOT NULL
    OR json_extract(${payload}, '$.forkedFrom.threadId') IN (
      SELECT thread_id FROM agent_driven_threads
    )
    -- A Space's main chat, so losing its tag later frees it of nothing.
    OR (
      json_extract(${payload}, '$.lineage.parentThreadId') IS NULL
      AND EXISTS (
        SELECT 1 FROM json_each(${payload}, '$.tags') WHERE value = 'vzn:coordinator'
      )
    )
  )`;
  // A message without a sender can be the chat's own agent continuing it, as after a handoff.
  const sentByAgent = (payload: string, threadId: string) => `(
    (
      json_extract(${payload}, '$.createdBy') = 'agent'
      AND json_extract(${payload}, '$.creationSource') = 'mcp'
      AND json_extract(${payload}, '$.senderThreadId') <> ${threadId}
    )
    OR json_extract(${payload}, '$.linkedSender') IS NOT NULL
    OR json_extract(${payload}, '$.createdBy') = 'system'
    OR (
      json_extract(${payload}, '$.scheduledTaskId') IS NOT NULL
      AND (
        json_extract(${payload}, '$.createdBy') = 'agent'
        OR json_extract(${payload}, '$.scheduledTaskId') IN (
          SELECT task_id FROM agent_driven_scheduled_tasks
        )
      )
    )
  )`;

  for (const [when, event] of [
    ["inserted", "INSERT"],
    ["updated", "UPDATE OF payload_json"],
  ] as const) {
    yield* sql.unsafe(`
      CREATE TRIGGER IF NOT EXISTS agent_driven_threads_thread_${when}
      AFTER ${event} ON orchestration_v2_projection_threads
      WHEN NOT EXISTS (SELECT 1 FROM agent_driven_threads WHERE thread_id = NEW.thread_id)
        AND ${startedByAgent("NEW.payload_json")}
      BEGIN
        INSERT OR IGNORE INTO agent_driven_threads (thread_id) VALUES (NEW.thread_id);
      END
    `);
    yield* sql.unsafe(`
      CREATE TRIGGER IF NOT EXISTS agent_driven_threads_message_${when}
      AFTER ${event} ON orchestration_v2_projection_messages
      WHEN NEW.role = 'user'
        AND NOT EXISTS (SELECT 1 FROM agent_driven_threads WHERE thread_id = NEW.thread_id)
        AND ${sentByAgent("NEW.payload_json", "NEW.thread_id")}
      BEGIN
        INSERT OR IGNORE INTO agent_driven_threads (thread_id) VALUES (NEW.thread_id);
      END
    `);
  }
  // A delegated child's result comes back to the chat that asked for it, so it is not a message.
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS agent_driven_threads_transferred
    AFTER INSERT ON orchestration_v2_projection_context_transfers
    WHEN NEW.type IN ('fork', 'merge_back')
      AND NEW.source_thread_id IN (SELECT thread_id FROM agent_driven_threads)
    BEGIN
      INSERT OR IGNORE INTO agent_driven_threads (thread_id) VALUES (NEW.target_thread_id);
    END
  `;

  yield* sql.unsafe(`
    INSERT OR IGNORE INTO agent_driven_threads (thread_id)
    SELECT thread_id FROM orchestration_v2_projection_messages AS messages
    WHERE role = 'user' AND ${sentByAgent("messages.payload_json", "messages.thread_id")}
  `);
  yield* sql.unsafe(`
    INSERT OR IGNORE INTO agent_driven_threads (thread_id)
    SELECT thread_id FROM orchestration_v2_projection_threads AS threads
    WHERE ${startedByAgent("threads.payload_json")}
  `);
  // Forks of those, and of their forks, and what was merged back into others.
  yield* sql`
    INSERT OR IGNORE INTO agent_driven_threads (thread_id)
    WITH RECURSIVE reached(thread_id) AS (
      SELECT thread_id FROM agent_driven_threads
      UNION
      SELECT next.thread_id
      FROM reached
      JOIN (
        SELECT
          json_extract(payload_json, '$.forkedFrom.threadId') AS source_id,
          thread_id
        FROM orchestration_v2_projection_threads
        UNION ALL
        SELECT source_thread_id, target_thread_id
        FROM orchestration_v2_projection_context_transfers
        WHERE type IN ('fork', 'merge_back')
      ) AS next ON next.source_id = reached.thread_id
    )
    SELECT thread_id FROM reached
  `;
});
