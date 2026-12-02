import { T, useGT, Var } from "gt-react";
import { CheckIcon, ExternalLinkIcon, PlayIcon, RotateCwIcon } from "lucide-react";
import { use, useEffect, useState, type ReactNode } from "react";

import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { cardTapText } from "@t3tools/shared/cardTaps";
import * as DateTime from "effect/DateTime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@t3tools/client-runtime/work-log/item-detail";

import { cn } from "../../lib/utils";
import { useTurnItemDetail } from "../../state/queries";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { ToastVisual, type ToastVisualKind } from "../ui/toastVisual";
import { actionCardFor, type ActionCard, type ActionStatus } from "@t3tools/shared/actionCards";
import { ChoiceLine } from "./ChoiceLine";
import { useCardTap } from "./useCardTap";
import { VznMemorySuggestionCard } from "./ProjectMemory";
import { VznArtifactCard } from "./artifacts/ArtifactParts";
import { testRunCounts, testRunName, testRunTitle, type TestRunCard } from "./testRuns";
import { useQuietThreadShell } from "../../state/entities";

function sceneFor(card: ActionCard): ToastVisualKind {
  if (card.status === "running") return "working";
  switch (card.kind) {
    case "push":
      return card.status === "failed" ? "failed" : "pushed";
    case "pr":
      return card.status === "failed" ? "failed" : "merged";
    case "deploy":
      return card.status === "failed" ? "deploy-failed" : "deploy-live";
    case "migration":
      return card.status === "failed" ? "failed" : "database";
    case "tests":
      return card.status === "failed" ? "failed" : "tests";
    case "memory":
    case "artifact":
      return "memory";
  }
}

/** Passed and failed counts in their colours, with where the tests ran; never the raw command. */
function TestRunCounts({ card }: { readonly card: TestRunCard }) {
  const gt = useGT();
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
      {card.passed !== null ? (
        <span className="text-success tabular-nums">
          <T>
            <Var>{card.passed}</Var> passed
          </T>
        </span>
      ) : null}
      {card.failed ? (
        <span className="text-destructive tabular-nums">
          <T>
            <Var>{card.failed}</Var> failed
          </T>
        </span>
      ) : null}
      <span className="truncate text-muted-foreground">{testRunName(card, gt)}</span>
    </span>
  );
}

function StatusPill({ status, label }: { readonly status: ActionStatus; readonly label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-xs",
        status === "done" && "bg-success/10 text-success",
        status === "failed" && "bg-destructive/10 text-destructive",
        status === "running" && "bg-info/10 text-info",
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

// An action toasts once, when it finished moments ago; history never toasts.
const toasted = new Set<string>();
const FRESH_MS = 20_000;

function useFinishToast(
  id: string,
  card: ActionCard,
  title: string,
  description: string,
  finishedAtMs: number | null,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- raises a toast, an external system, when a fresh action settles
  useEffect(() => {
    if (card.status === "running" || finishedAtMs === null || toasted.has(id)) return;
    toasted.add(id);
    if (Date.now() - finishedAtMs > FRESH_MS) return;
    toastManager.add({
      type: card.status === "failed" ? "error" : "success",
      title,
      description,
      data: { visual: sceneFor(card), hideCopyButton: true },
    });
  }, [id, card, title, description, finishedAtMs]);
}

function Shell({
  card,
  title,
  statusLabel,
  children,
  actions,
}: {
  readonly card: ActionCard;
  readonly title: ReactNode;
  readonly statusLabel: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="my-1.5 overflow-hidden rounded-xl border bg-card text-card-foreground">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <ToastVisual kind={sceneFor(card)} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-sm">{title}</span>
            <StatusPill status={card.status} label={statusLabel} />
          </div>
          {children}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
    </div>
  );
}

function Mono({ children }: { readonly children: ReactNode }) {
  return <span className="truncate font-mono text-muted-foreground text-xs">{children}</span>;
}

type OutcomeCard = Exclude<ActionCard, { kind: "memory" | "artifact" }>;

function VznActionCard({
  id,
  card,
  finishedAtMs = null,
}: {
  readonly id: string;
  readonly card: OutcomeCard;
  /** Set once the full output is in, so a toast carries it. */
  readonly finishedAtMs?: number | null;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const [showDetail, setShowDetail] = useState(false);
  const statusLabel =
    card.status === "running"
      ? gt("Running")
      : card.status === "failed"
        ? gt("Failed")
        : gt("Done");
  const send = ctx.onSendAppMessage;
  const request = useCardTap(id, 0);

  let title: string;
  let summary: string;
  let body: ReactNode = null;
  let actions: ReactNode = null;
  let detail: string | null = null;

  switch (card.kind) {
    case "push":
      title = card.status === "failed" ? gt("Push failed") : gt("Pushed to GitHub");
      summary = card.branch ?? "";
      body = (
        <Mono>
          {card.branch ?? gt("current branch")}
          {card.commits ? ` · ${card.commits}` : ""}
        </Mono>
      );
      break;
    case "pr": {
      title = card.number
        ? gt("Pull request #{number}", { number: card.number })
        : gt("Pull request");
      summary = card.title ?? card.url ?? "";
      body = card.title ? <Mono>{card.title}</Mono> : null;
      const prUrl = card.url;
      actions = prUrl ? (
        <Button size="xs" variant="outline" onClick={(event) => ctx.openPullRequest(event, prUrl)}>
          <ExternalLinkIcon />
          <T>Open</T>
        </Button>
      ) : null;
      break;
    }
    case "deploy":
      title =
        card.status === "failed"
          ? gt("Deploy failed")
          : card.status === "running"
            ? gt("Deploying to Vercel")
            : gt("Deploy live");
      summary =
        (card.status === "failed" ? card.log?.split("\n").at(-1) : card.url) ??
        (card.production ? gt("Production") : gt("Preview"));
      body = (
        <Mono>
          {card.production ? gt("Production") : gt("Preview")}
          {card.url ? ` · ${card.url.replace(/^https:\/\//, "")}` : ""}
        </Mono>
      );
      detail = card.log;
      actions = (
        <>
          {card.url && card.status === "done" ? (
            <Button
              size="xs"
              variant="outline"
              render={<a href={card.url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon />
              <T>Visit</T>
            </Button>
          ) : null}
          {card.status === "failed" && send ? (
            <Button
              size="xs"
              disabled={request.disabled}
              onClick={() =>
                void request.tap(
                  0,
                  cardTapText({
                    choice: "Retry the Vercel deploy and fix what failed",
                    card: "Deploy failed",
                  }),
                )
              }
            >
              {request.chosen === null ? <RotateCwIcon /> : <CheckIcon />}
              <T>Retry</T>
            </Button>
          ) : null}
        </>
      );
      break;
    case "migration":
      title = card.applied ? gt("Migration applied") : gt("Supabase migration");
      summary = card.name ?? "";
      body = <Mono>{card.name ?? gt("New migration")}</Mono>;
      detail = card.sql;
      actions =
        !card.applied && card.status !== "running" && send ? (
          <Button
            size="xs"
            disabled={request.disabled}
            onClick={() =>
              void request.tap(
                0,
                cardTapText({
                  choice: card.name
                    ? `Apply the Supabase migration ${card.name}`
                    : "Apply the pending Supabase migration",
                  card: "Supabase migration",
                }),
              )
            }
          >
            {request.chosen === null ? <PlayIcon /> : <CheckIcon />}
            <T>Apply</T>
          </Button>
        ) : null;
      break;
    case "tests":
      title = testRunTitle(card, gt);
      summary = testRunCounts(card, gt) ?? testRunName(card, gt);
      body = <TestRunCounts card={card} />;
      break;
  }

  useFinishToast(id, card, title, summary, finishedAtMs);

  return (
    <Shell
      card={card}
      title={title}
      statusLabel={statusLabel}
      actions={
        <>
          {detail ? (
            <Button size="xs" variant="ghost" onClick={() => setShowDetail((open) => !open)}>
              {showDetail ? <T>Hide</T> : card.kind === "migration" ? <T>SQL</T> : <T>Logs</T>}
            </Button>
          ) : null}
          {actions}
        </>
      }
    >
      {body}
      <ChoiceLine
        label={
          request.chosen === null
            ? undefined
            : card.kind === "deploy"
              ? gt("Retry")
              : card.kind === "migration"
                ? gt("Apply")
                : undefined
        }
        choice={request}
      />
      {detail && showDetail ? (
        <pre
          className={cn(
            "mt-2 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs",
            card.kind === "migration" && "text-success",
          )}
        >
          {detail}
        </pre>
      ) : null}
    </Shell>
  );
}

/** A card for a timeline item; once the action settles, loads the output the wire left out. */
export function VznActionCardRow({
  id,
  projectedItem,
}: {
  readonly id: string;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
}) {
  const ctx = use(TimelineRowCtx);
  const wireItem = projectedItem.item;
  const settled = actionCardFor(wireItem)?.status !== "running";
  const detail = useTurnItemDetail(
    settled && turnItemNeedsDetailFetch(wireItem)
      ? {
          environmentId: ctx.activeThreadEnvironmentId,
          threadId: projectedItem.sourceThreadId,
          itemId: projectedItem.sourceItemId,
          revision: turnItemDetailRevision(wireItem),
        }
      : null,
    ctx.turnItemSource?.detail,
  );
  const fetched = detail.data?.item;
  const card = actionCardFor(fetched?.type === wireItem.type ? fetched : wireItem);
  const completedAt = wireItem.completedAt;
  const finishedAtMs =
    settled && !detail.isPending && completedAt !== null
      ? DateTime.toEpochMillis(completedAt)
      : null;
  if (card?.kind === "memory") {
    return (
      <VznMemorySuggestionCard
        id={`${projectedItem.sourceThreadId}:${projectedItem.sourceItemId}`}
        threadRef={scopeThreadRef(ctx.activeThreadEnvironmentId, projectedItem.sourceThreadId)}
        line={card.line}
        reason={card.reason}
      />
    );
  }
  if (card?.kind === "artifact") {
    return (
      <ArtifactCardRow
        threadRef={scopeThreadRef(ctx.activeThreadEnvironmentId, projectedItem.sourceThreadId)}
        card={card}
      />
    );
  }
  return card ? <VznActionCard id={id} card={card} finishedAtMs={finishedAtMs} /> : null;
}

function ArtifactCardRow({
  threadRef,
  card,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly card: Extract<ActionCard, { kind: "artifact" }>;
}) {
  const shell = useQuietThreadShell(threadRef);
  return <VznArtifactCard threadRef={threadRef} projectId={shell?.projectId ?? null} {...card} />;
}
