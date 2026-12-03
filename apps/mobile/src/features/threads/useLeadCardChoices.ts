import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { cardTaps, type SavedCardTap } from "@t3tools/shared/cardTaps";
import { leadReplyCards } from "@t3tools/shared/leadReader";
import { Atom } from "effect/reactivity";
import { useMemo } from "react";

import type { SentCardTap } from "./CardTapMessages";
import { environmentThreadDetails } from "../../state/threads";

const NO_THREAD_ATOM = Atom.make<EnvironmentThreadStructure | null>(null);

/** What was picked on each of a reply's cards, by card index, and the messages those taps sent. */
export function useLeadCardChoices(
  markdown: string,
  environmentId: EnvironmentId,
  source: { readonly threadId: ThreadId; readonly messageId: string } | undefined,
): { readonly choices: ReadonlyMap<number, number>; readonly sent: ReadonlyArray<SentCardTap> } {
  const tapsJson = useAtomValue(
    source === undefined || leadReplyCards(markdown).length === 0
      ? NO_THREAD_ATOM
      : environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, source.threadId)),
    // Selected as a primitive so other updates to the thread never change the result.
    (thread) =>
      thread === null || source === undefined
        ? "[]"
        : JSON.stringify(
            cardTaps(thread.projection).filter((tap) => tap.sourceId === source.messageId),
          ),
  );
  return useMemo(() => {
    const taps = JSON.parse(tapsJson) as ReadonlyArray<SavedCardTap>;
    return {
      choices: new Map(taps.map((tap) => [tap.cardIndex, tap.optionIndex])),
      sent: taps.filter(({ text }) => text !== ""),
    };
  }, [tapsJson]);
}
