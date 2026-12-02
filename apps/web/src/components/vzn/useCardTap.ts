import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import { MessageId } from "@t3tools/contracts";
import { cardTapChoice, cardTapMessageId } from "@t3tools/shared/cardTaps";
import { useGT } from "gt-react";
import { Atom } from "effect/reactivity";
import { use, useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { environmentThreadDetails } from "../../state/threads";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { toastManager } from "../ui/toast";

const NO_THREAD = Atom.make<EnvironmentThreadStructure | null>(null);

/**
 * One card's choice. The saved thread says what was picked, so it survives a reload and shows on
 * other devices; a tap sends in the background, and a failed one opens the card again.
 */
export function useCardTap(sourceId: string, cardIndex: number) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const saved = useAtomValue(
    ctx.threadRef === null ? NO_THREAD : environmentThreadDetails.quietThreadAtom(ctx.threadRef),
    (thread) => (thread === null ? null : cardTapChoice(thread.projection, sourceId, cardIndex)),
  );
  // Holds the pick only until the saved thread has it, so undoing that message opens the card.
  const [pending, setPending] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // Two clicks in one task both see the card open, before a render can lock it.
  const sending = useRef(false);
  if (saved !== null && pending !== null) setPending(null);
  const send = ctx.onSendAppMessage;
  const chosen = saved ?? pending;
  const tap = async (optionIndex: number, text: string) => {
    if (send === undefined || chosen !== null || sending.current) return;
    sending.current = true;
    setPending(optionIndex);
    setFailed(false);
    try {
      await send(
        text,
        MessageId.make(cardTapMessageId({ sourceId, cardIndex, optionIndex }, randomUUID())),
      );
    } catch (error) {
      setPending(null);
      setFailed(true);
      toastManager.add({
        type: "error",
        title: gt("Could not send your choice"),
        description: error instanceof Error ? error.message : undefined,
      });
    }
    sending.current = false;
  };
  return {
    chosen,
    failed: failed && chosen === null,
    disabled: send === undefined || chosen !== null,
    tap,
  };
}
