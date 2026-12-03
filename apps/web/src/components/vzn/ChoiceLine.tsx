import type { SavedCardTap } from "@t3tools/shared/cardTaps";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { use, useId, useState } from "react";

import { TimelineRowCtx } from "../chat/timelineRowContext";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { useCardTap } from "./useCardTap";

/**
 * What was picked on a card, with the exact message its agent got, or that the pick did not go out.
 * `label` is undefined while the card is open.
 */
export function ChoiceLine(props: {
  readonly label: string | undefined;
  readonly choice: Pick<ReturnType<typeof useCardTap>, "failed" | "saved">;
}) {
  const gt = useGT();
  const { onSendAppMessage: send } = use(TimelineRowCtx);
  const [open, setOpen] = useState(false);
  // Stays set after a success: the saved thread takes a moment to show the new run.
  const [resent, setResent] = useState<string | null>(null);
  const textId = useId();
  const { failed, saved } = props.choice;
  const resend = async ({ messageId, text }: SavedCardTap) => {
    if (send === undefined) return;
    setResent(messageId);
    try {
      await send(text);
    } catch (error) {
      setResent(null);
      toastManager.add({
        type: "error",
        title: gt("Could not send your choice"),
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };
  return (
    <div className="empty:hidden">
      <p role="status" className="empty:hidden" data-card-choice="">
        {failed ? (
          <span className="mt-2 block text-destructive text-xs">
            {gt("Your choice was not sent. Tap again.")}
          </span>
        ) : props.label === undefined ? null : (
          <span className="mt-2 flex items-center gap-1.5 text-muted-foreground text-xs">
            <CheckIcon className="size-3.5 shrink-0 text-success" aria-hidden />
            {gt("You chose: {choice}", { choice: props.label })}
          </span>
        )}
      </p>
      {props.label === undefined || saved === null || saved.text === "" ? null : (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={open}
            aria-controls={textId}
            data-scroll-anchor-ignore
            onClick={() => setOpen((value) => !value)}
          >
            {open ? gt("Hide message") : gt("Show message")}
          </Button>
          {saved.failed && send !== undefined ? (
            <Button
              size="xs"
              variant="outline"
              disabled={resent === saved.messageId}
              onClick={() => void resend(saved)}
            >
              {gt("Send again")}
            </Button>
          ) : null}
          <p
            id={textId}
            hidden={!open}
            className="w-full whitespace-pre-wrap break-words rounded-md bg-muted/60 px-2 py-1.5 text-xs"
          >
            {saved.text}
          </p>
        </div>
      )}
    </div>
  );
}
