import type { UsageSummary, UsageThreadBucket } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeSessionIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * Names the thread that owns each session and drops sessions this server has no thread for, so
 * only its own threads go over the wire. Subagents, side chats and workflow steps count toward the
 * listed thread they live in.
 */
export const nameUsageThreads = Effect.fn("UsageService.nameThreads")(
  function* (summary: UsageSummary) {
    const sessions = summary.threads ?? [];
    if (sessions.length === 0) return summary;
    const sql = yield* SqlClient.SqlClient;
    const sessionIds = encodeSessionIds([...new Set(sessions.map((cell) => cell.sessionId))]);
    const rows = yield* sql<{ readonly native_id: string; readonly owner_id: string }>`
    SELECT
      json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') AS native_id,
      CASE
        WHEN json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
          OR json_extract(thread.payload_json, '$.lineage.sideChat') = 1
          OR json_extract(thread.payload_json, '$.lineage.workflowStep') = 1
        THEN COALESCE(json_extract(thread.payload_json, '$.lineage.rootThreadId'), thread.thread_id)
        ELSE thread.thread_id
      END AS owner_id
    FROM orchestration_v2_projection_provider_threads AS provider
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
    WHERE thread.deleted_at IS NULL
      AND json_extract(provider.payload_json, '$.nativeThreadRef.nativeId') IN (
        SELECT value FROM json_each(${sessionIds})
      )
    ORDER BY thread.created_at ASC
  `;
    const owners = new Map<string, string>();
    // The oldest thread wins when a fork reuses its source's native session.
    for (const row of rows) if (!owners.has(row.native_id)) owners.set(row.native_id, row.owner_id);
    const threads: UsageThreadBucket[] = [];
    for (const cell of sessions) {
      const threadId = owners.get(cell.sessionId);
      if (threadId !== undefined) threads.push({ ...cell, threadId });
    }
    return { ...summary, threads };
  },
  (effect, summary) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("could not name usage threads", { cause }).pipe(
          Effect.as({ ...summary, threads: [] }),
        ),
      ),
    ),
);
