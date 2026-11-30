import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { toVznAgent } from "./agents";
import {
  MAX_TRAY_ID_LENGTH,
  MAX_TRAY_TITLE_LENGTH,
  shortenTrayTitle,
  trayStatusFor,
} from "./trayStatus";

const lead = toVznAgent({ name: "kratos", lead: true, filePath: "", prompt: "" } as never);
const bob = toVznAgent({ name: "bob", filePath: "", prompt: "" } as never);
const agents = [lead, bob];

const thread = (
  id: string,
  options: {
    readonly title?: string;
    readonly runtime?: { status: string; lastError: string | null } | null;
    readonly asks?: boolean;
    readonly archived?: boolean;
    readonly updatedAt?: string;
  } = {},
) =>
  ({
    environmentId: "env",
    id,
    title: options.title ?? `[Bob] ${id}`,
    lineage: { parentThreadId: null },
    source: { tags: [] },
    archivedAt: options.archived ? "2026-11-29T07:00:00.000Z" : null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.asks === true,
    runtime: options.runtime ?? null,
    createdAt: "2026-11-29T06:00:00.000Z",
    updatedAt: options.updatedAt ?? "2026-11-29T06:00:00.000Z",
  }) as unknown as EnvironmentThreadShell;

const running = { status: "running", lastError: null };

describe("trayStatusFor", () => {
  it("counts work in progress and threads waiting on you, newest first", () => {
    const status = trayStatusFor(
      [
        thread("a", { runtime: running }),
        thread("b", { runtime: { status: "queued", lastError: null } }),
        thread("c", { asks: true, title: "Older ask", updatedAt: "2026-11-29T06:01:00.000Z" }),
        thread("d", { asks: true, title: "Newer ask", updatedAt: "2026-11-29T06:05:00.000Z" }),
        thread("e", { runtime: running, archived: true }),
        thread("f"),
      ],
      agents,
    );
    expect(status).toMatchObject({ working: 2, needsYou: 2, blocked: 0 });
    expect(status.needsYouThreads.map((item) => item.title)).toEqual(["Newer ask", "Older ask"]);
    expect(status.needsYouThreads[0]).toEqual({
      environmentId: "env",
      threadId: "d",
      title: "Newer ask",
    });
  });

  it("marks a crew member blocked when its latest task failed", () => {
    const status = trayStatusFor(
      [thread("x", { runtime: { status: "idle", lastError: "boom" } })],
      agents,
    );
    expect(status.blocked).toBe(1);
  });

  it("lists at most five threads that need you", () => {
    const threads = Array.from({ length: 8 }, (_, index) => thread(`t${index}`, { asks: true }));
    const status = trayStatusFor(threads, agents);
    expect(status.needsYou).toBe(8);
    expect(status.needsYouThreads).toHaveLength(5);
  });
});

describe("tray status limits", () => {
  it("shortens long titles so main never rejects the update", () => {
    const status = trayStatusFor([thread("a", { asks: true, title: "t".repeat(5_000) })], agents);
    const title = status.needsYouThreads[0]?.title ?? "";
    expect(title.length).toBeLessThanOrEqual(MAX_TRAY_TITLE_LENGTH);
    expect(title.endsWith("…")).toBe(true);
    expect(shortenTrayTitle("short")).toBe("short");
  });

  it("never leaves half a surrogate pair", () => {
    const title = shortenTrayTitle(`${"a".repeat(198)}🚀🚀`);
    expect(title.length).toBeLessThanOrEqual(MAX_TRAY_TITLE_LENGTH);
    expect(title).toBe(`${"a".repeat(198)}…`);
  });

  it("leaves out threads whose IDs are over the limit instead of cutting them", () => {
    const long = "x".repeat(MAX_TRAY_ID_LENGTH + 1);
    const status = trayStatusFor(
      [thread(long, { asks: true }), thread("ok", { asks: true })],
      agents,
    );
    expect(status.needsYou).toBe(2);
    expect(status.needsYouThreads.map((t) => t.threadId)).toEqual(["ok"]);
  });
});
