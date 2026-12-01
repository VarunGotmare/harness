import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react";
import { CircleCheckIcon } from "lucide-react";

import { m, type MessageResolver } from "~/i18n/messages";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { cn } from "~/lib/utils";

import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { safePullRequestHref, type ResolvedPullRequestPill } from "./resolvedThreadFooter.logic";

function PullRequestPillLink({
  pill,
  threadRef,
}: {
  readonly pill: ResolvedPullRequestPill;
  readonly threadRef: ScopedThreadRef | undefined;
}) {
  const openPullRequest = useOpenPrLink(threadRef);
  const href = safePullRequestHref(pill.url);
  const content = (
    <>
      <span className="shrink-0 tabular-nums">#{pill.number}</span>
      {pill.branch ? (
        <span className="min-w-0 truncate font-mono font-normal text-muted-foreground text-xs">
          {pill.branch}
        </span>
      ) : null}
    </>
  );
  const className = "inline-flex min-w-0 items-baseline gap-2 font-medium";
  if (href === null) {
    return (
      <span data-resolved-pr-pill={pill.number} className={className}>
        {content}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      data-resolved-pr-pill={pill.number}
      className={cn(className, "hover:underline")}
      onClick={(event) => openPullRequest(event, href)}
    >
      {content}
    </a>
  );
}

/**
 * What sits above the composer once a thread is resolved: its pull request, if it has one, and a
 * banner that says sending reopens it, with a Reopen button for reopening without sending.
 */
export function resolvedThreadBannerItems(
  input: {
    readonly reopening: boolean;
    readonly reopenDisabled: boolean;
    readonly onReopen: () => void;
    readonly pullRequest: ResolvedPullRequestPill | null;
    readonly threadRef: ScopedThreadRef | undefined;
    readonly onDismissPullRequest: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem[] {
  const pill = input.pullRequest;
  const items: ComposerBannerStackItem[] = [];
  if (pill !== null) {
    const presentation = PULL_REQUEST_STATE_PRESENTATION[pill.state];
    items.push({
      id: `resolved-pr:${pill.key}`,
      variant: "default",
      icon: <presentation.Icon className={presentation.toneClassName} />,
      title: <PullRequestPillLink pill={pill} threadRef={input.threadRef} />,
      actions: (
        <span className={cn("px-1 font-medium text-xs", presentation.toneClassName)}>
          {resolve(presentation.label)}
        </span>
      ),
      dismissLabel: resolve(msg("Hide pull request")),
      onDismiss: input.onDismissPullRequest,
    });
  }
  items.push({
    id: "resolved-thread",
    variant: "info",
    icon: <CircleCheckIcon />,
    title: resolve(msg("This thread is resolved.")),
    description: resolve(msg("Send a message to reopen it.")),
    actions: (
      <Button
        size="xs"
        variant="secondary"
        data-resolved-reopen=""
        disabled={input.reopenDisabled || input.reopening}
        onClick={input.onReopen}
      >
        {input.reopening ? resolve(msg("Reopening…")) : resolve(msg("Reopen"))}
      </Button>
    ),
  });
  return items;
}
