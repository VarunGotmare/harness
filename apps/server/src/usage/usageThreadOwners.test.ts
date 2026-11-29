import type { UsageDay, UsageSummary } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { nameUsageThreads } from "./usageThreadOwners.ts";

const cell = (sessionId: string) => ({
  day: "2026-08-07" as UsageDay,
  provider: "claude" as const,
  sessionId,
  totals: {
    uncachedInputTokens: 1,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 1,
    reasoningTokens: 0,
  },
  costUsd: 1,
  records: 1,
  unpricedRecords: 0,
});

it.effect("names the thread that owns each session and drops the rest", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threads = [
      ["root", "2026-08-01T00:00:00.000Z", "{}", null],
      [
        "helper",
        "2026-08-02T00:00:00.000Z",
        '{"lineage":{"relationshipToParent":"subagent","rootThreadId":"root"}}',
        null,
      ],
      ["fork", "2026-08-03T00:00:00.000Z", "{}", null],
      ["gone", "2026-08-01T00:00:00.000Z", "{}", "2026-08-05T00:00:00.000Z"],
    ] as const;
    for (const [id, createdAt, payload, deletedAt] of threads) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, deleted_at, payload_json
        ) VALUES (
          ${id}, 'project-1', ${id}, 'claudeAgent', 'full-access', 'default',
          ${createdAt}, ${createdAt}, ${deletedAt}, ${payload}
        )
      `;
    }
    const providerThreads = [
      ["p-root", "root", "s-root"],
      ["p-helper", "helper", "s-helper"],
      ["p-fork", "fork", "s-root"],
      ["p-gone", "gone", "s-gone"],
    ] as const;
    for (const [id, threadId, nativeId] of providerThreads) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_provider_threads (
          provider_thread_id, thread_id, provider, status, updated_at, payload_json
        ) VALUES (
          ${id}, ${threadId}, 'claudeAgent', 'idle', '2026-08-01T00:00:00.000Z',
          ${JSON.stringify({ nativeThreadRef: { nativeId } })}
        )
      `;
    }

    const named = yield* nameUsageThreads({
      threads: [cell("s-root"), cell("s-helper"), cell("s-gone"), cell("cli-only")],
    } as unknown as UsageSummary);

    assert.deepStrictEqual(
      named.threads?.map((entry) => [entry.sessionId, entry.threadId]),
      [
        ["s-root", "root"],
        ["s-helper", "root"],
      ],
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
