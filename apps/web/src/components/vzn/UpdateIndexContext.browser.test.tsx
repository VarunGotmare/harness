import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { memo, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import type { TimelineEntry } from "../../session-logic";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { UpdateIndexProvider, useUpdateIndex } from "./UpdateIndexContext";
import { linkFixture, PR_KEY, PR_URL } from "./updateCards.test-fixtures";
import { leadReplyCards } from "@t3tools/shared/leadReader";
import { VznReplyCards } from "./VznUpdateCards";

const threads = vi.hoisted(() => ({ list: [] as unknown[] }));

vi.mock("../../state/threads", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const original = await importOriginal<typeof import("../../state/threads")>();
  return {
    ...original,
    environmentThreadShells: {
      ...original.environmentThreadShells,
      quietThreadShellsAtom: Atom.make(() => threads.list),
    },
  };
});
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useQuietThreadShell: (ref: { readonly threadId: string } | null) =>
    threads.list.find((thread) => (thread as { id: string }).id === ref?.threadId) ?? null,
}));
vi.mock("./VznReplyThread", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./VznReplyThread")>()),
  useReportsToLead: () => null,
}));
vi.mock("../../state/presentation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/presentation")>()),
  useEnvironmentPresentation: () => ({ presentation: { connection: { phase: "connected" } } }),
}));

const env = EnvironmentId.make("env");
const threadRef = scopeThreadRef(env, ThreadId.make("lead"));
const card = (text: string) =>
  `\`\`\`vzn-card\n${JSON.stringify({ type: "update", kind: "fix", text, pr: PR_URL })}\n\`\`\``;
const message = (id: string, text: string, streaming = false) => ({
  kind: "message" as const,
  id,
  message: { id, role: "assistant", text, streaming, createdAt: "2026-12-01T10:00:00.000Z" },
});

function Timeline(props: {
  readonly entries: ReadonlyArray<ReturnType<typeof message>>;
  readonly onShowMessage: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const ctx = {
    threadRef,
    activeThreadEnvironmentId: env,
    timestampFormat: "24-hour",
    findActive: false,
  } as unknown as Parameters<typeof TimelineRowCtx.Provider>[0]["value"];
  return (
    <TimelineRowCtx.Provider value={ctx}>
      <UpdateIndexProvider
        entries={props.entries as unknown as ReadonlyArray<TimelineEntry>}
        rows={props.entries}
        threadRef={threadRef}
        environmentId={env}
        onShowMessage={props.onShowMessage}
        getRoot={() => root.current}
      >
        <div ref={root}>
          {props.entries.map(({ message: { id, text, streaming, createdAt } }) =>
            streaming ? null : (
              <div key={id} data-reply={id}>
                <VznReplyCards
                  messageId={id}
                  createdAt={createdAt}
                  cards={leadReplyCards(text)}
                  line={null}
                />
              </div>
            ),
          )}
        </div>
      </UpdateIndexProvider>
    </TimelineRowCtx.Provider>
  );
}

it("reads the pull request from its thread, moves the card and focuses it", async () => {
  threads.list = [
    { id: "lead", environmentId: "env", projectId: "p", title: "Lead", pullRequests: [] },
    {
      id: "child",
      environmentId: "env",
      projectId: "p",
      title: "[Bob] Filters",
      pullRequests: [linkFixture()],
    },
  ];
  const onShowMessage = vi.fn();
  const first = message("m1", card("Opened it"));
  await using screen = await render(<Timeline entries={[first]} onShowMessage={onShowMessage} />);
  const liveIn = () =>
    document.querySelector("[data-live-card]")?.closest<HTMLElement>("[data-reply]")?.dataset.reply;
  expect(liveIn()).toBe("m1");
  expect(document.querySelector("[data-live-card]")?.textContent).toContain("Passing");

  // A reply still being written doesn't take the card yet.
  await screen.rerender(
    <Timeline
      entries={[first, message("m2", card("Fixed"), true)]}
      onShowMessage={onShowMessage}
    />,
  );
  expect(liveIn()).toBe("m1");

  await screen.rerender(
    <Timeline entries={[first, message("m2", card("Fixed"))]} onShowMessage={onShowMessage} />,
  );
  expect(liveIn()).toBe("m2");
  await screen.getByRole("button", { name: /Opened it/ }).click();
  expect(onShowMessage).toHaveBeenCalledWith("m2");
  await vi.waitFor(() =>
    expect((document.activeElement as HTMLElement | null)?.dataset.liveCard).toBe(PR_KEY),
  );
});

it("does not redraw the cards while a reply streams", async () => {
  threads.list = [
    { id: "lead", environmentId: "env", projectId: "p", title: "Lead", pullRequests: [] },
  ];
  const draws = vi.fn();
  const Probe = memo(function Probe() {
    useUpdateIndex();
    draws();
    return null;
  });
  const probe = <Probe />;
  const first = message("m1", card("Opened it"));
  const at = (count: number) => {
    const entries = [first, message("m2", "word ".repeat(count), true)];
    return (
      <UpdateIndexProvider
        entries={entries as unknown as ReadonlyArray<TimelineEntry>}
        rows={entries}
        threadRef={threadRef}
        environmentId={env}
        onShowMessage={() => undefined}
        getRoot={() => null}
      >
        {probe}
      </UpdateIndexProvider>
    );
  };
  await using screen = await render(at(1));
  const before = draws.mock.calls.length;
  for (let count = 2; count < 40; count += 1) await screen.rerender(at(count));
  expect(draws).toHaveBeenCalledTimes(before);
});

it("moves the card to text sent with send_to_user, and not to text for another thread", async () => {
  threads.list = [
    {
      id: "lead",
      environmentId: "env",
      projectId: "p",
      title: "Lead",
      pullRequests: [linkFixture()],
    },
  ];
  const Where = () => {
    const group = useUpdateIndex()?.index.groups.get(PR_KEY);
    return <p data-live-in={group?.liveMessageId}>{group?.mentions.length}</p>;
  };
  const sent = (id: string, more: object = {}) => ({
    kind: "sent-message" as const,
    id,
    createdAt: "2026-12-01T10:01:00.000Z",
    text: card("Sent"),
    ...more,
  });
  const entries = [
    message("m1", card("Opened it")),
    sent("s1"),
    sent("s2", { recipientThreadId: "other" }),
  ];
  await using _screen = await render(
    <UpdateIndexProvider
      entries={entries as unknown as ReadonlyArray<TimelineEntry>}
      rows={entries}
      threadRef={threadRef}
      environmentId={env}
      onShowMessage={() => undefined}
      getRoot={() => null}
    >
      <Where />
    </UpdateIndexProvider>,
  );
  const where = document.querySelector<HTMLElement>("[data-live-in]");
  expect(where?.dataset.liveIn).toBe("s1");
  expect(where?.textContent).toBe("2");
});
