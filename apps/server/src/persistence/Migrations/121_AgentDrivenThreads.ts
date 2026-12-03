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
    CREATE TABLE IF NOT EXISTS agent_driven_scheduled_tasks (
      task_id TEXT NOT NULL,
      -- The chat whose agent made or changed it. Empty for one VZN cannot name.
      editor_thread_id TEXT NOT NULL,
      PRIMARY KEY (task_id, editor_thread_id)
    )
  `;
  yield* sql`
    INSERT OR IGNORE INTO agent_driven_scheduled_tasks (task_id, editor_thread_id)
    SELECT task_id, '' FROM scheduled_tasks WHERE created_by = 'agent'
  `;

  // A row that is not readable JSON, or does not say who made it, counts as an agent's: the write
  // goes through and the chat asks. CASE runs in order, so no JSON function sees such a row.
  const readable = (payload: string) => `
    CASE
      WHEN json_valid(${payload}) IS NOT 1 THEN 0
      ELSE json_extract(${payload}, '$.createdBy') IN ('user', 'agent', 'system')
        AND json_type(${payload}, '$.createdBy') = 'text'
    END IS 1
  `;

  const startedByAgent = (payload: string) => `CASE WHEN NOT (${readable(payload)}) THEN 1 ELSE (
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
  ) END`;
  const parentOf = (thread: string) => `
    CASE WHEN json_valid(${thread}.payload_json)
      THEN CASE WHEN json_extract(${thread}.payload_json, '$.lineage.relationshipToParent') = 'subagent'
        THEN json_extract(${thread}.payload_json, '$.lineage.parentThreadId') END END
  `;
  // The chats a user message reaches: its own, and those it reports to. Left out are the chat that
  // sent it and those that chat reports to, so a chat's own reminder or child leaves it alone.
  // Without a sender, it can be the chat's own agent continuing it, as after a handoff.
  const reached = (payload: string, threadId: string) => {
    const safe = `(CASE WHEN json_valid(${payload}) THEN ${payload} ELSE '{}' END)`;
    const read = (path: string) => `json_extract(${safe}, '$.${path}')`;
    return `
      SELECT thread_id FROM (
        WITH RECURSIVE
          senders(sender) AS (
            SELECT '' WHERE NOT (${readable(payload)})
              OR ${read("createdBy")} = 'system'
              OR ${read("linkedSender")} IS NOT NULL
              OR (
                ${read("createdBy")} = 'agent'
                AND ${read("scheduledTaskId")} IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM agent_driven_scheduled_tasks
                  WHERE task_id = ${read("scheduledTaskId")}
                )
              )
            UNION
            SELECT ${read("senderThreadId")}
            WHERE ${read("createdBy")} = 'agent'
              AND ${read("creationSource")} = 'mcp'
              AND ${read("senderThreadId")} IS NOT NULL
            UNION
            SELECT editor_thread_id FROM agent_driven_scheduled_tasks
            WHERE task_id = ${read("scheduledTaskId")}
          ),
          own(sender, thread_id) AS (
            SELECT sender, sender FROM senders
            UNION
            SELECT own.sender, ${parentOf("child")}
            FROM own
            JOIN orchestration_v2_projection_threads AS child ON child.thread_id = own.thread_id
            WHERE ${parentOf("child")} IS NOT NULL
          ),
          steered(sender, thread_id) AS (
            SELECT sender, ${threadId} FROM senders
            UNION
            SELECT steered.sender, ${parentOf("child")}
            FROM steered
            JOIN orchestration_v2_projection_threads AS child
              ON child.thread_id = steered.thread_id
            WHERE ${parentOf("child")} IS NOT NULL
          )
        SELECT DISTINCT steered.thread_id FROM steered
        WHERE steered.thread_id NOT IN (SELECT thread_id FROM agent_driven_threads)
          AND NOT EXISTS (
          SELECT 1 FROM own
          WHERE own.sender = steered.sender AND own.thread_id = steered.thread_id
        )
      )
    `;
  };

  const reachedByTransfer = (type: string, source: string, target: string) => `
    SELECT thread_id FROM (
      WITH RECURSIVE steered(thread_id) AS (
        SELECT ${target}
        WHERE ${type} IN ('fork', 'merge_back')
          AND ${source} IN (SELECT thread_id FROM agent_driven_threads)
        UNION
        SELECT ${parentOf("child")}
        FROM steered
        JOIN orchestration_v2_projection_threads AS child ON child.thread_id = steered.thread_id
        WHERE ${parentOf("child")} IS NOT NULL
      )
      SELECT thread_id FROM steered
      WHERE thread_id NOT IN (SELECT thread_id FROM agent_driven_threads)
    )
  `;

  // A trigger's OR IGNORE does not hold when an upsert fires it, as the upsert's own conflict rule
  // replaces it. So each trigger picks only chats that are not saved yet.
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
      BEGIN
        INSERT OR IGNORE INTO agent_driven_threads (thread_id)
        ${reached("NEW.payload_json", "NEW.thread_id")};
      END
    `);
  }
  // A delegated child's result comes back to the chat that asked for it, so it is not a message.
  yield* sql.unsafe(`
    CREATE TRIGGER IF NOT EXISTS agent_driven_threads_transferred
    AFTER INSERT ON orchestration_v2_projection_context_transfers
    BEGIN
      INSERT OR IGNORE INTO agent_driven_threads (thread_id)
      ${reachedByTransfer("NEW.type", "NEW.source_thread_id", "NEW.target_thread_id")};
    END
  `);

  // Old messages go through the same trigger: writing one back unchanged runs it.
  yield* sql`
    UPDATE orchestration_v2_projection_messages SET payload_json = payload_json
    WHERE role = 'user'
      AND CASE WHEN json_valid(payload_json) THEN
        json_extract(payload_json, '$.createdBy') IS NOT 'user'
        OR json_extract(payload_json, '$.linkedSender') IS NOT NULL
        OR json_extract(payload_json, '$.scheduledTaskId') IS NOT NULL
      ELSE 1 END
  `;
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
          CASE WHEN json_valid(payload_json)
            THEN json_extract(payload_json, '$.forkedFrom.threadId') END AS source_id,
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
