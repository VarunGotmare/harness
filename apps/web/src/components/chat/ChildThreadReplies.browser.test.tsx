import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { type LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { MessagesTimeline } from "./MessagesTimeline";

const LEAD = ThreadId.make("thread-lead");

// The timeline renders inside a delegated child that reports to LEAD.
vi.mock(import("../vzn/VznReplyThread"), async (original) => ({
  ...(await original()),
  useReportsToLead: () => LEAD,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-12-02T10:00:00.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];
type Message = Extract<Entry, { kind: "message" }>["message"];

function message(id: string, overrides: Partial<Message> & Pick<Message, "role" | "text">): Entry {
  return {
    id: `entry-${id}`,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: MessageId.make(id),
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
      ...overrides,
    },
  };
}

async function renderTimeline(entries: ReadonlyArray<Entry>) {
  const container = document.createElement("div");
  container.style.cssText = "height: 1200px; width: 900px; display: flex; flex-direction: column;";
  await render(
    <MessagesTimeline
      isWorking={false}
      listRef={createRef<LegendListRef | null>()}
      latestRun={null}
      turnDiffSummaries={[]}
      runs={[]}
      routeThreadKey={`environment-local:thread-${Math.random().toString(36).slice(2)}`}
      onOpenThread={() => {}}
      onForkFromRun={async () => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={ENVIRONMENT_ID}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={null}
      onAnchorReady={() => {}}
      onAnchorSizeChanged={() => {}}
      contentInsetEndAdjustment={0}
      emptyPlaceholderInset={0}
      liveFollowEnabled
      onIsAtEndChange={() => {}}
      timelineEntries={entries as Entry[]}
    />,
    { container },
  );
  return container;
}

const taskRun = RunId.make("run-task");
const askRun = RunId.make("run-ask");

describe("a delegated child's replies", () => {
  it("folds the coordinator's task reply and shows the reply to the user's own question", async () => {
    const container = await renderTimeline([
      message("task", {
        role: "user",
        text: "Release VZN 0.5.11",
        runId: taskRun,
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: LEAD,
      }),
      message("task-reply", { role: "assistant", text: "Released and pushed.", runId: taskRun }),
      message("ask", {
        role: "user",
        text: "status?",
        runId: askRun,
        createdBy: "user",
        creationSource: "web",
      }),
      message("ask-reply", {
        role: "assistant",
        text: "Waiting on the release workflow.",
        runId: askRun,
      }),
    ]);

    await vi.waitFor(() => {
      expect(container.textContent).toContain("Waiting on the release workflow.");
    });
    const folded = [...container.querySelectorAll<HTMLElement>("[data-sent-to-thread]")];
    expect(folded).toHaveLength(1);
    expect(folded[0]!.getAttribute("data-sent-to-thread")).toBe(LEAD);
    // The coordinator's report stays folded until it is opened.
    expect(container.textContent).not.toContain("Released and pushed.");
    expect(folded[0]!.textContent).not.toContain("Waiting on the release workflow.");
  });

  it("keeps folding a reply to a follow-up the coordinator sent", async () => {
    const container = await renderTimeline([
      message("followup", {
        role: "user",
        text: "Also tag the release.",
        runId: askRun,
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: LEAD,
      }),
      message("followup-reply", { role: "assistant", text: "Tagged v0.5.11.", runId: askRun }),
    ]);

    await vi.waitFor(() => {
      expect(container.querySelectorAll("[data-sent-to-thread]")).toHaveLength(1);
    });
    expect(container.textContent).not.toContain("Tagged v0.5.11.");
  });
});
