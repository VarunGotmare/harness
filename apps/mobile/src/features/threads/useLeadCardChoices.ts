import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { cardTaps } from "@t3tools/shared/cardTaps";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "../../state/threads";

const NO_THREAD_ATOM = Atom.make<EnvironmentThreadStructure | null>(null);

/** What was picked on each of a reply's cards, by card index. */
export function useLeadCardChoices(
  markdown: string,
  environmentId: EnvironmentId,
  source: { readonly threadId: ThreadId; readonly messageId: string } | undefined,
): ReadonlyMap<number, number> {
  const choices = useAtomValue(
    source === undefined || !markdown.includes("```vzn-card")
      ? NO_THREAD_ATOM
      : environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, source.threadId)),
    // Selected as a primitive so other updates to the thread never change the result.
    (thread) =>
      thread === null || source === undefined
        ? ""
        : cardTaps(thread.projection)
            .filter((tap) => tap.sourceId === source.messageId)
            .map((tap) => `${tap.cardIndex}:${tap.optionIndex}`)
            .join(","),
  );
  return new Map(
    choices === ""
      ? []
      : choices.split(",").map((pair) => {
          const [card, option] = pair.split(":");
          return [Number(card), Number(option)] as const;
        }),
  );
}
