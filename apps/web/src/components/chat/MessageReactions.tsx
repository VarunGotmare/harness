import type { MessageId, OrchestrationV2MessageReaction } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { SmilePlusIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TimelineRowCtx } from "./timelineRowContext";

const QUICK_REACTIONS = ["👀", "✅", "👍", "❤️", "🎉", "🙏"];

const PILL_CLASS =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

type Reactions = ReadonlyArray<OrchestrationV2MessageReaction> | undefined;

function useToggleReaction(messageId: MessageId) {
  const ctx = use(TimelineRowCtx);
  const setReaction = useOrchestrationCommand(threadEnvironment.setMessageReaction);
  const threadRef = ctx.threadRef;
  if (!threadRef) return null;
  return (emoji: string, reacted: boolean) =>
    void setReaction({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, messageId, emoji, reacted },
    });
}

function groupReactions(reactions: Reactions) {
  const groups = new Map<string, { user: boolean; agent: boolean }>();
  for (const reaction of reactions ?? []) {
    const group = groups.get(reaction.emoji) ?? { user: false, agent: false };
    group[reaction.by] = true;
    groups.set(reaction.emoji, group);
  }
  return [...groups];
}

/** How many reacted with one emoji: you, VZN, or both. */
export function reactionCount(by: { readonly user: boolean; readonly agent: boolean }): number {
  return Number(by.user) + Number(by.agent);
}

/** Reactions on a message, from the user and from agents. A click toggles the user's own. */
export function MessageReactionChips({
  messageId,
  reactions,
  className,
}: {
  readonly messageId: MessageId;
  readonly reactions: Reactions;
  readonly className?: string;
}) {
  const gt = useGT();
  const toggle = useToggleReaction(messageId);
  const groups = groupReactions(reactions);
  if (groups.length === 0) return null;

  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      {groups.map(([emoji, by]) => {
        const who = by.user && by.agent ? gt("You and VZN") : by.user ? gt("You") : gt("VZN");
        return (
          <SharedTooltipTrigger
            key={emoji}
            render={
              <button
                type="button"
                aria-pressed={by.user}
                aria-label={gt("{emoji} from {who}", { emoji, who })}
                disabled={toggle === null}
                className={cn(
                  PILL_CLASS,
                  by.user
                    ? "border-primary/60 bg-primary/10 text-foreground"
                    : "border-border/70 bg-muted/40 text-muted-foreground",
                  toggle ? "hover:border-primary/60" : "cursor-default",
                )}
                onClick={() => toggle?.(emoji, !by.user)}
              />
            }
            label={who}
          >
            <span aria-hidden>{emoji}</span>
            <span className="tabular-nums">{reactionCount(by)}</span>
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}

/** A small button that opens quick reactions for a message. */
export function MessageReactionPicker({
  messageId,
  reactions,
}: {
  readonly messageId: MessageId;
  readonly reactions: Reactions;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const toggle = useToggleReaction(messageId);
  if (toggle === null) return null;
  const mine = new Set(
    (reactions ?? []).filter((reaction) => reaction.by === "user").map((r) => r.emoji),
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={<Button type="button" size="xs" variant="ghost" aria-label={gt("React")} />}
          />
        }
        label={gt("React")}
      >
        <SmilePlusIcon className="size-3" />
      </SharedTooltipTrigger>
      <PopoverPopup align="end" side="top" padding="compact">
        <div className="flex items-center gap-0.5">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-pressed={mine.has(emoji)}
              aria-label={emoji}
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                mine.has(emoji) && "bg-primary/10",
              )}
              onClick={() => {
                setOpen(false);
                toggle(emoji, !mine.has(emoji));
              }}
            >
              <span aria-hidden>{emoji}</span>
            </button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
