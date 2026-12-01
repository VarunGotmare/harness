import { T, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import {
  choiceLetter,
  type ChoiceCardOption,
  type ChoiceCardState,
  type ChoiceClosedReason,
} from "./choiceCard.logic";

/** "Closed", or "Closed · Expired" with its reason; shared by the transcript and composer. */
export function ChoiceClosedLabel({
  reason,
}: {
  readonly reason?: ChoiceClosedReason | undefined;
}) {
  const gt = useGT();
  const detail =
    reason === "expired"
      ? gt("Expired", { $context: "a question that can no longer be answered" })
      : reason === "answered_elsewhere"
        ? gt("Answered elsewhere")
        : null;
  return (
    <span data-choice-closed-reason={reason ?? ""}>
      <T>Closed</T>
      {detail === null ? null : ` · ${detail}`}
    </span>
  );
}

/** The square letter badge (A, B, C…) that leads every option row. */
function ChoiceLetterBadge({
  index,
  className,
}: {
  readonly index: number;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      data-choice-letter={choiceLetter(index)}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background/60 font-medium text-muted-foreground text-xs tabular-nums",
        className,
      )}
    >
      {choiceLetter(index)}
    </span>
  );
}

/** One option: letter badge, bold label, muted one-line description, ✓ when chosen. */
export function ChoiceOptionRowContent({
  index,
  option,
  chosen,
  trailing,
}: {
  readonly index: number | null;
  readonly option: ChoiceCardOption;
  readonly chosen: boolean;
  readonly trailing?: ReactNode;
}) {
  return (
    <>
      {index === null ? null : <ChoiceLetterBadge index={index} />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-start">
        <span className="font-medium text-foreground text-sm" dir={textDirection(option.label)}>
          {option.label}
        </span>
        {option.description && option.description !== option.label ? (
          <span
            className="line-clamp-2 text-muted-foreground text-xs"
            dir={textDirection(option.description)}
          >
            {option.description}
          </span>
        ) : null}
      </span>
      {trailing}
      {chosen ? (
        <CheckIcon
          aria-hidden
          data-choice-chosen=""
          className="mt-1 size-4 shrink-0 text-muted-foreground"
        />
      ) : null}
    </>
  );
}

const ROW =
  "flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * A question as a quiet card with lettered options. Open, each option answers it; answered, it
 * shrinks to the question plus the chosen option; closed, it is one line marked "Closed" with why,
 * and nothing on it can be clicked.
 */
export function ChoiceCard({
  question,
  options,
  state,
  pendingIndex = null,
  disabled = false,
  onPick,
  className,
}: {
  readonly question: string;
  readonly options: ReadonlyArray<ChoiceCardOption>;
  readonly state: ChoiceCardState;
  /** The option being sent, shown chosen before the answer lands. */
  readonly pendingIndex?: number | null;
  readonly disabled?: boolean;
  readonly onPick?: ((index: number) => void) | undefined;
  readonly className?: string;
}) {
  const gt = useGT();
  const shell = cn(
    "w-full min-w-0 rounded-xl border border-border/60 bg-muted/25 px-1.5 py-1.5",
    className,
  );
  if (state.kind === "closed") {
    return (
      <div className={shell} data-choice-card="closed">
        <p className="truncate px-2.5 pt-1 text-muted-foreground text-sm">{question}</p>
        <p className="px-2.5 pb-1 text-muted-foreground/80 text-xs">
          <ChoiceClosedLabel reason={state.reason} />
        </p>
      </div>
    );
  }
  if (state.kind === "answered") {
    return (
      <div className={shell} data-choice-card="answered">
        <p className="px-2.5 pt-1 pb-1.5 text-muted-foreground text-sm">{question}</p>
        <div className={cn(ROW, "bg-background/50")} aria-label={gt("Chosen answer")}>
          <ChoiceOptionRowContent
            index={state.index}
            option={{ label: state.label, description: state.description }}
            chosen
          />
        </div>
      </div>
    );
  }
  return (
    <div className={shell} data-choice-card="open" role="group" aria-label={question}>
      <p className="px-2.5 pt-1 pb-1.5 text-muted-foreground text-sm">{question}</p>
      <div className="grid gap-0.5">
        {options.map((option, index) => {
          const chosen = pendingIndex === index;
          return (
            <button
              // oxlint-disable-next-line react/no-array-index-key -- options never reorder, and labels can repeat, so the index keeps keys unique
              key={`${index}:${option.label}`}
              type="button"
              aria-pressed={chosen}
              disabled={disabled || onPick === undefined}
              onClick={() => onPick?.(index)}
              className={cn(
                ROW,
                chosen ? "bg-background/60" : "hover:bg-background/50",
                (disabled || onPick === undefined) && !chosen && "cursor-default opacity-70",
              )}
            >
              <ChoiceOptionRowContent index={index} option={option} chosen={chosen} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
