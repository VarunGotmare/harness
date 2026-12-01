import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import type { VznAgent } from "./agents";
import {
  EMPTY_SHIP_LEDGER,
  SHIP_DAILY_CAP,
  SHIP_FRESH_MS,
  localDay,
  parseShipLedger,
  planShipMoment,
  shipEvents,
  shipScale,
  type ShipEvent,
} from "./shipMoments";

const NOW = new Date(2026, 11, 1, 12, 0, 0).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const BOB = { name: "bob", label: "Bob" } as VznAgent;

const event = (key: string, overrides: Partial<ShipEvent> = {}): ShipEvent => ({
  key,
  agentName: "bob",
  environmentId: "e1" as ShipEvent["environmentId"],
  threadId: "t1" as ShipEvent["threadId"],
  at: NOW - 60_000,
  lines: 100,
  pullRequestNumber: 1,
  scale: "medium",
  ...overrides,
});

describe("shipScale", () => {
  it("scales with the size of the change", () => {
    expect(shipScale(5, true)).toBe("small");
    expect(shipScale(120, true)).toBe("medium");
    expect(shipScale(900, true)).toBe("big");
  });

  it("guesses when the size is unknown", () => {
    expect(shipScale(null, true)).toBe("medium");
    expect(shipScale(null, false)).toBe("small");
  });
});

describe("shipEvents", () => {
  const thread = (overrides: Record<string, unknown>) =>
    ({
      id: "t1",
      environmentId: "e1",
      title: "[Bob] Fix it",
      deletedAt: null,
      archivedAt: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      latestRun: { runId: "r1", status: "completed" },
      runtime: { status: "idle", lastError: null },
      updatedAt: iso(NOW - 1000),
      source: { tags: [] },
      lineage: { parentThreadId: null },
      pullRequests: [],
      ...overrides,
    }) as unknown as EnvironmentThreadShell;

  it("reads a merged pull request with its size and merge time", () => {
    const [shipped] = shipEvents(
      [
        thread({
          pullRequests: [
            {
              repository: "o/r",
              number: 42,
              source: "agent",
              linkedAt: iso(NOW - 3_600_000),
              snapshot: {
                state: "merged",
                mergedAt: iso(NOW - 5_000),
                updatedAt: iso(NOW),
                additions: 500,
                deletions: 20,
              },
            },
          ],
        }),
      ],
      [BOB],
    );
    expect(shipped).toMatchObject({
      key: "e1:t1:pr:o/r#42",
      agentName: "bob",
      at: NOW - 5_000,
      lines: 520,
      scale: "big",
    });
  });

  it("counts a task marked done without a pull request", () => {
    expect(shipEvents([thread({ source: { tags: ["vzn:done"] } })], [BOB])).toMatchObject([
      { key: "e1:t1:done", scale: "small", pullRequestNumber: null },
    ]);
  });

  it("ignores open pull requests and threads no agent owns", () => {
    const open = thread({
      pullRequests: [
        {
          repository: "o/r",
          number: 1,
          source: "agent",
          linkedAt: iso(NOW),
          snapshot: { state: "open", updatedAt: iso(NOW) },
        },
      ],
    });
    expect(shipEvents([open], [BOB])).toEqual([]);
    expect(
      shipEvents([thread({ title: "Untagged", source: { tags: ["vzn:done"] } })], [BOB]),
    ).toEqual([]);
  });
});

describe("planShipMoment", () => {
  it("plays a fresh ship once and remembers it", () => {
    const first = planShipMoment([event("a")], EMPTY_SHIP_LEDGER, NOW);
    expect(first.play?.key).toBe("a");
    expect(first.ledger).toEqual({ seen: ["a"], day: localDay(NOW), count: 1 });
    const again = planShipMoment([event("a")], first.ledger, NOW + 1000);
    expect(again.play).toBeNull();
    expect(again.ledger).toBe(first.ledger);
  });

  it("never replays old merges when the app opens, but marks them seen", () => {
    const old = event("old", { at: NOW - SHIP_FRESH_MS - 1 });
    const plan = planShipMoment([old], EMPTY_SHIP_LEDGER, NOW);
    expect(plan.play).toBeNull();
    expect(plan.ledger.seen).toEqual(["old"]);
    expect(plan.ledger.count).toBe(0);
  });

  it("makes one moment of several ships, the biggest", () => {
    const plan = planShipMoment(
      [event("s", { scale: "small" }), event("b", { scale: "big" }), event("m")],
      EMPTY_SHIP_LEDGER,
      NOW,
    );
    expect(plan.play?.key).toBe("b");
    expect(plan.ledger.seen).toEqual(["s", "b", "m"]);
    expect(plan.ledger.count).toBe(1);
  });

  it("stops celebrating at the daily cap, then starts again the next day", () => {
    let ledger = EMPTY_SHIP_LEDGER;
    const played: string[] = [];
    for (let index = 0; index < SHIP_DAILY_CAP + 2; index += 1) {
      const plan = planShipMoment([event(`k${index}`)], ledger, NOW + index);
      if (plan.play) played.push(plan.play.key);
      ledger = plan.ledger;
    }
    expect(played).toHaveLength(SHIP_DAILY_CAP);
    expect(ledger.count).toBe(SHIP_DAILY_CAP);
    const tomorrow = NOW + 24 * 60 * 60_000;
    const next = planShipMoment([event("new", { at: tomorrow - 1000 })], ledger, tomorrow);
    expect(next.play?.key).toBe("new");
    expect(next.ledger.count).toBe(1);
  });
});

describe("parseShipLedger", () => {
  it("survives missing or broken storage", () => {
    expect(parseShipLedger(null)).toEqual(EMPTY_SHIP_LEDGER);
    expect(parseShipLedger("{nope")).toEqual(EMPTY_SHIP_LEDGER);
    expect(parseShipLedger('{"seen":["a",3],"day":"2026-12-01","count":2}')).toEqual({
      seen: ["a"],
      day: "2026-12-01",
      count: 2,
    });
  });
});
