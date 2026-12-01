import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { SpaceThreadUpdate } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { threadLane, type ThreadLane } from "./lanes";

/**
 * The live status list a Space's main chat shows: from a Space update, or from a `vzn-status`
 * block the lead writes instead of prose. Each row keeps the section it was reported in and
 * strikes through once its thread finishes, so the card updates without a new message.
 */

/** Matches `SPACE_STATUS_FENCE` in the server's Space main chat instructions. */
const STATUS_FENCE = "vzn-status";

export type StatusSection = "working" | "waiting" | "parked" | "done";
export const STATUS_SECTIONS: ReadonlyArray<StatusSection> = [
  "working",
  "waiting",
  "parked",
  "done",
];

export interface StatusEntry {
  readonly threadId: string;
  /** Shown until the live thread is known, such as a title from a Space update. */
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  /** The section it was reported in; without one it follows the thread's live lane. */
  readonly section?: StatusSection | undefined;
}

export interface StatusRow {
  readonly threadId: string;
  readonly title: string;
  readonly note: string | null;
  readonly section: StatusSection;
  /** The thread finished since, so the row strikes through. */
  readonly finished: boolean;
  /** The thread is known in this project, so the row links to it; otherwise it is plain text. */
  readonly linked: boolean;
}

function sectionOfUpdate(state: SpaceThreadUpdate["state"]): StatusSection {
  switch (state) {
    case "working":
      return "working";
    case "needs_you":
    case "failed":
      return "waiting";
    case "done":
      return "parked";
  }
}

function sectionOfLane(lane: ThreadLane): StatusSection {
  switch (lane) {
    case "working":
      return "working";
    case "waiting":
      return "waiting";
    case "review":
      return "parked";
    case "finished":
      return "done";
  }
}

export const entriesFromUpdates = (
  updates: ReadonlyArray<SpaceThreadUpdate>,
): ReadonlyArray<StatusEntry> =>
  updates.map((update) => ({
    threadId: update.threadId,
    title: update.title,
    note: update.detail,
    section: sectionOfUpdate(update.state),
  }));

type LiveShell = Parameters<typeof threadLane>[0] & Pick<EnvironmentThreadShell, "id" | "title">;

/** Rows in section order, each with its live title and whether it has finished. */
export function statusRows(
  entries: ReadonlyArray<StatusEntry>,
  shells: ReadonlyMap<string, LiveShell>,
  fallbackTitle: string,
): ReadonlyArray<StatusRow> {
  const seen = new Set<string>();
  const rows: StatusRow[] = [];
  for (const entry of entries) {
    if (seen.has(entry.threadId)) continue;
    seen.add(entry.threadId);
    const shell = shells.get(entry.threadId);
    const lane = shell === undefined ? null : threadLane(shell);
    rows.push({
      threadId: entry.threadId,
      title: shell?.title.trim() || entry.title?.trim() || fallbackTitle,
      note: entry.note?.trim() || null,
      section: entry.section ?? (lane === null ? "parked" : sectionOfLane(lane)),
      finished: lane === "finished",
      linked: shell !== undefined,
    });
  }
  return STATUS_SECTIONS.flatMap((section) => rows.filter((row) => row.section === section));
}

export type StatusSummary =
  | { readonly kind: "needs-you"; readonly count: number }
  | { readonly kind: "moving"; readonly count: number }
  | { readonly kind: "quiet" };

/** What the one line under the header says, from the rows that have not finished. */
export function statusSummary(rows: ReadonlyArray<StatusRow>): StatusSummary {
  const open = rows.filter((row) => !row.finished);
  const waiting = open.filter((row) => row.section === "waiting").length;
  if (waiting > 0) return { kind: "needs-you", count: waiting };
  const working = open.filter((row) => row.section === "working").length;
  if (working > 0) return { kind: "moving", count: working };
  return { kind: "quiet" };
}

// Plain text only: one line, no angle brackets, so the lead's words never read as markup.
const PlainLine = (max: number) =>
  Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\r\n<>]*$/),
  );

const StatusBlockSchema = Schema.Struct({
  summary: Schema.optional(PlainLine(200)),
  threads: Schema.Array(
    Schema.Struct({
      threadId: PlainLine(200),
      note: Schema.optional(PlainLine(200)),
      state: Schema.optional(Schema.Literals(["working", "waiting", "parked", "done"])),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(30)),
});

export interface StatusBlock {
  readonly summary: string | null;
  readonly entries: ReadonlyArray<StatusEntry>;
}

const decodeBlock = Schema.decodeUnknownOption(StatusBlockSchema);

const STATUS_BLOCK = new RegExp(
  "^[ \\t]*```[ \\t]*" + STATUS_FENCE + "[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n[ \\t]*```[ \\t]*$",
  "m",
);

/** The first valid `vzn-status` block in a reply, and the reply without it. */
export function extractStatusBlock(text: string): {
  readonly status: StatusBlock | null;
  readonly text: string;
} {
  const match = STATUS_BLOCK.exec(text);
  if (match === null) return { status: null, text };
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1] ?? "");
  } catch {
    return { status: null, text };
  }
  return Option.match(decodeBlock(parsed), {
    onNone: () => ({ status: null, text }),
    onSome: (block) => ({
      status: {
        summary: block.summary ?? null,
        entries: block.threads.map((thread) => ({
          threadId: thread.threadId,
          note: thread.note,
          section: thread.state,
        })),
      },
      text: `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    }),
  });
}
