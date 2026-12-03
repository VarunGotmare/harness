// oxlint-disable react/no-array-index-key -- a reply's parts and lines never move, and two may read alike
import type { LeadCardType } from "@t3tools/shared/leadCards";
import type { LeadReply } from "@t3tools/shared/leadReader";
import { useGT } from "gt-react";
import { FileTextIcon, LoaderCircleIcon } from "lucide-react";

const CARD = "animate-step-in rounded-xl border border-border/70 bg-card/60 px-3.5 py-3";

/** A card that could not be drawn, or the words one had no room for: plain text, no actions. */
function FallbackCard(props: {
  readonly cardType: LeadCardType | null;
  readonly lines: ReadonlyArray<string>;
  readonly rest?: boolean;
}) {
  const gt = useGT();
  const titles: Record<LeadCardType, string> = {
    handoff: gt("Handed off"),
    done: gt("Done"),
    needs_you: gt("Needs you"),
    stat: gt("Numbers"),
    report: gt("Report"),
    review: gt("Agent review, not a GitHub approval"),
    release: gt("Release, reported by the agent"),
    screenshots: gt("Screenshots"),
    update: gt("Update"),
  };
  const title = props.cardType === null ? gt("Update") : titles[props.cardType];
  return (
    <article className={CARD} data-lead-card="fallback">
      <p className="mb-1.5 flex items-center gap-1.5 text-muted-foreground text-xs">
        <FileTextIcon className="size-3.5 shrink-0" aria-hidden />
        {props.rest ? gt("{title}: the rest", { title }) : title}
      </p>
      {props.lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">{gt("This card could not be read.")}</p>
      ) : (
        <ul className="grid gap-1">
          {props.lines.map((line, index) => (
            <li
              key={index}
              className="wrap-anywhere text-muted-foreground text-xs first:text-foreground first:text-sm"
            >
              {line}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** Under a reply's cards: the blocks that are not cards, words cards had no room for, and a wait. */
export function VznLeadFallbackCards(props: { readonly reply: LeadReply }) {
  const gt = useGT();
  const cards = props.reply.parts.flatMap((part, index) => {
    switch (part.kind) {
      case "fallback":
        return [<FallbackCard key={index} cardType={part.cardType} lines={part.lines} />];
      case "status":
        return part.more.length === 0
          ? []
          : [<FallbackCard key={index} cardType={null} lines={part.more} rest />];
      case "pending":
        return [
          <div
            key={index}
            className={`${CARD} flex items-center gap-2 text-muted-foreground text-xs`}
            data-lead-card="pending"
          >
            <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
            {gt("Writing a card…")}
          </div>,
        ];
      default:
        return [];
    }
  });
  return cards.length === 0 ? null : <div className="mt-2 grid gap-2">{cards}</div>;
}
