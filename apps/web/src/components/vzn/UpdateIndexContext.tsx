import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";

import type { TimelineEntry } from "../../session-logic";
import { environmentThreadShells } from "../../state/threads";
import {
  buildUpdateIndex,
  mentionedKeys,
  resolveUpdateLinks,
  timelineMentions,
  type Mention,
  type UpdateIndex,
  type UpdateLinks,
} from "./updateIndex";

interface UpdateIndexValue {
  readonly index: UpdateIndex;
  /** Scrolls to a group's live card and focuses it. */
  readonly showLiveCard: (key: string) => void;
}

/** Null outside a chat timeline, where every reply stands alone. */
export const UpdateIndexCtx = createContext<UpdateIndexValue | null>(null);

export const useUpdateIndex = () => use(UpdateIndexCtx);

const FOCUS_FRAMES = 90;

/** A virtual list mounts the row a few frames after it starts to scroll there. */
function focusLiveCard(root: ParentNode, key: string, frames = FOCUS_FRAMES) {
  const card = [...root.querySelectorAll<HTMLElement>("[data-live-card]")].find(
    (element) => element.dataset.liveCard === key,
  );
  if (card !== undefined) {
    card.focus({ preventScroll: true });
    return;
  }
  if (frames > 0) requestAnimationFrame(() => focusLiveCard(root, key, frames - 1));
}

interface Snapshot {
  readonly mentions: ReadonlyArray<Mention>;
  readonly shown: ReadonlyArray<string>;
}

function indexFromText(snapshotText: string, linksText: string, threadId: string | null) {
  const { mentions, shown } = JSON.parse(snapshotText) as Snapshot;
  const links = JSON.parse(linksText) as UpdateLinks;
  const shownIds = new Set(shown);
  return buildUpdateIndex(mentions, links, threadId, (id) => shownIds.has(id));
}

/**
 * One index for the whole timeline. Its inputs are compared as text, so a streaming reply or a
 * busy thread elsewhere doesn't rebuild it or re-render the cards.
 */
export function UpdateIndexProvider(props: {
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly rows: ReadonlyArray<{
    readonly kind: string;
    readonly id: string;
    readonly message?: { readonly id: string };
  }>;
  readonly threadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly onShowMessage: (messageId: string) => void;
  readonly getRoot: () => ParentNode | null;
  readonly children: ReactNode;
}) {
  const { environmentId, onShowMessage, getRoot } = props;
  const threadId = props.threadRef?.threadId ?? null;
  const mentions = timelineMentions(props.entries);
  const ids = new Set(mentions.map((mention) => mention.messageId));
  const shown =
    ids.size === 0
      ? []
      : props.rows.flatMap((row) =>
          row.kind === "message" && row.message !== undefined && ids.has(row.message.id)
            ? [row.message.id]
            : row.kind === "sent-message" && ids.has(row.id)
              ? [row.id]
              : [],
        );
  const snapshotText = JSON.stringify({ mentions, shown } satisfies Snapshot);
  const mentionedText = JSON.stringify(mentionedKeys(mentions));
  const linksText = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    JSON.stringify(
      resolveUpdateLinks({
        threads,
        environmentId,
        threadId,
        mentioned: JSON.parse(mentionedText) as ReturnType<typeof mentionedKeys>,
      }),
    ),
  );
  // The timeline passes new handlers as it streams; the cards keep one that calls the latest.
  const handlers = useRef({ onShowMessage, getRoot });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the latest handlers for clicks without redrawing the cards
  useEffect(() => {
    handlers.current = { onShowMessage, getRoot };
  });
  const showLiveCard = (index: UpdateIndex, key: string) => {
    const group = index.groups.get(key);
    if (group === undefined) return;
    handlers.current.onShowMessage(group.liveMessageId);
    const root = handlers.current.getRoot();
    if (root !== null) focusLiveCard(root, key);
  };
  const inputs = JSON.stringify([snapshotText, linksText, threadId]);
  const read = () => {
    const index = indexFromText(snapshotText, linksText, threadId);
    const value: UpdateIndexValue = { index, showLiveCard: (key) => showLiveCard(index, key) };
    return { inputs, value };
  };
  const [held, setHeld] = useState(read);
  if (held.inputs !== inputs) setHeld(read());
  return <UpdateIndexCtx value={held.value}>{props.children}</UpdateIndexCtx>;
}
