import type { MessageId } from "@t3tools/contracts";
import { create } from "zustand";

interface ThreadReplayState {
  /** Thread key whose replay is open, if any. */
  readonly openThreadKey: string | null;
  /** A pending request for the chat timeline to scroll to a message. */
  readonly reveal: {
    readonly threadKey: string;
    readonly messageId: MessageId;
    readonly nonce: number;
  } | null;
}

export const useThreadReplayStore = create<ThreadReplayState>()(() => ({
  openThreadKey: null,
  reveal: null,
}));

export function openThreadReplay(threadKey: string): void {
  useThreadReplayStore.setState({ openThreadKey: threadKey });
}

export function closeThreadReplay(): void {
  useThreadReplayStore.setState({ openThreadKey: null });
}

export function revealMessageInTimeline(threadKey: string, messageId: MessageId): void {
  useThreadReplayStore.setState((state) => ({
    openThreadKey: null,
    reveal: { threadKey, messageId, nonce: (state.reveal?.nonce ?? 0) + 1 },
  }));
}

export function consumeTimelineReveal(nonce: number): void {
  useThreadReplayStore.setState((state) =>
    state.reveal?.nonce === nonce ? { reveal: null } : state,
  );
}
