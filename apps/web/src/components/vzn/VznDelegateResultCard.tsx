import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { cardTapText } from "@t3tools/shared/cardTaps";
import { T, useGT } from "gt-react";
import { BotIcon, ChevronDownIcon, ExternalLinkIcon, MessagesSquareIcon } from "lucide-react";
import { createContext, use, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useQuietThreadShell } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { formatShortTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { MessageCopyButton } from "../chat/MessageCopyButton";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { ChoiceCard } from "../chat/ChoiceCard";
import { childTookNewerTurn, delegateChoiceState } from "../chat/choiceCard.logic";
import { AgentFace } from "./AgentFace";
import { crewHandoffFor } from "./agents";
import {
  delegateCardView,
  delegateChoiceMessage,
  extractDelegateChoices,
  parseDelegatedCompletion,
  type DelegateResult,
  type DelegateResultStatus,
} from "@t3tools/shared/delegateResults";
import { ChoiceLine } from "./ChoiceLine";
import { useCardTap } from "./useCardTap";
import { useVznAgents } from "./useAgentWorkspace";

const STATUS_TONE: Record<DelegateResultStatus, string> = {
  completed: "bg-success/10 text-success",
  failed: "bg-destructive/10 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
  interrupted: "bg-warning/10 text-warning",
};

/**
 * Cards for a delegated-completion message, or `fallback`. Only the server's completion delivery
 * sets `delegatedCompletion` on a message, so another agent's message that merely looks like one,
 * such as a `t3_thread_send`, stays plain; and only that marker's task ids become cards, with
 * their titles, threads and statuses read from this thread's own task records.
 */
export function VznDelegateResultGate(props: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly fallback: ReactNode;
}) {
  const completion = useAtomValue(
    environmentThreadDetails.threadAtom(props.threadRef),
    (thread) =>
      thread?.projection.messages.find((message) => message.id === props.messageId)
        ?.delegatedCompletion,
  );
  const tasks = useAtomValue(
    environmentThreadDetails.threadAtom(props.threadRef),
    (thread) => thread?.projection.subagents,
  );
  const results =
    completion === undefined
      ? null
      : parseDelegatedCompletion(props.text, completion.taskIds, tasks ?? []);
  // What you sent after this message, joined so the selector returns a stable string.
  const laterUserText = useAtomValue(
    environmentThreadDetails.threadAtom(props.threadRef),
    (thread) => {
      const messages = thread?.projection.messages ?? [];
      const index = messages.findIndex((message) => message.id === props.messageId);
      if (index === -1) return "";
      return messages
        .slice(index + 1)
        .filter(
          (message) =>
            message.role === "user" &&
            message.delegatedCompletion === undefined &&
            message.senderThreadId === undefined,
        )
        .map((message) => message.text)
        .join(LATER_MESSAGE_SEPARATOR);
    },
  );
  // A newer choice offer from a delegated result replaces this one.
  const superseded = useAtomValue(
    environmentThreadDetails.threadAtom(props.threadRef),
    (thread) => {
      const messages = thread?.projection.messages ?? [];
      const index = messages.findIndex((message) => message.id === props.messageId);
      return (
        index !== -1 &&
        messages
          .slice(index + 1)
          .some(
            (message) =>
              message.delegatedCompletion !== undefined &&
              extractDelegateChoices(message.text).choices !== null,
          )
      );
    },
  );
  const laterUserMessages =
    laterUserText === "" ? [] : laterUserText.split(LATER_MESSAGE_SEPARATOR);
  return results === null ? (
    props.fallback
  ) : (
    <LaterMessagesCtx
      value={{
        messageId: props.messageId,
        userMessages: laterUserMessages,
        superseded,
        offeredAt: props.createdAt,
      }}
    >
      <VznDelegateResultCards results={results} text={props.text} createdAt={props.createdAt} />
    </LaterMessagesCtx>
  );
}

const LATER_MESSAGE_SEPARATOR = "\u0000";
const LaterMessagesCtx = createContext<{
  /** The message that brought the offer. */
  readonly messageId: string;
  readonly userMessages: ReadonlyArray<string>;
  readonly superseded: boolean;
  /** When the offer arrived; a newer turn in its child thread makes it stale. */
  readonly offeredAt: string;
}>({ messageId: "", userMessages: [], superseded: false, offeredAt: "" });

/** The message a parent thread gets when its delegated tasks finish, one compact card per task. */
function VznDelegateResultCards(props: {
  readonly results: ReadonlyArray<DelegateResult>;
  readonly text: string;
  readonly createdAt: string;
}) {
  const ctx = use(TimelineRowCtx);
  return (
    <div className="group flex flex-col gap-1.5" data-delegate-results="">
      {props.results.map((result, index) => (
        <DelegateResultCard key={result.taskId} result={result} index={index} />
      ))}
      <div className="flex items-center justify-end gap-1 pe-1 text-muted-foreground text-xs tabular-nums">
        {formatShortTimestamp(props.createdAt, ctx.timestampFormat)}
        <MessageCopyButton text={props.text} variant="ghost" />
      </div>
    </div>
  );
}

function DelegateResultCard({
  result,
  index,
}: {
  readonly result: DelegateResult;
  readonly index: number;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const { agents } = useVznAgents();
  const [expanded, setExpanded] = useState(false);
  const crew = result.title ? crewHandoffFor(result.title, agents) : null;
  const name = crew?.agent.label ?? result.agentName ?? gt("Agent");
  const statusLabel: Record<DelegateResultStatus, string> = {
    completed: gt("Done"),
    failed: gt("Failed"),
    cancelled: gt("Cancelled"),
    interrupted: gt("Interrupted"),
  };
  const childThreadId = result.childThreadId;
  const view = delegateCardView(result);
  const showBody = view.expandable;
  // Find reads the DOM, so the full result stays mounted but hidden while find is open.
  const bodyMounted = showBody && (expanded || ctx.findActive);

  return (
    <article
      className="w-full min-w-0 rounded-xl border border-border/70 bg-card/60 px-3.5 py-3"
      data-delegate-result={result.taskId}
    >
      <header className="flex min-w-0 items-center gap-2">
        {crew ? (
          <AgentFace agent={crew.agent} size={22} />
        ) : (
          <BotIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="shrink-0 font-medium text-sm">{name}</span>
        {result.taskTitle ? (
          <span className="min-w-0 flex-1 truncate text-muted-foreground text-sm">
            {result.taskTitle}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        {result.status ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium text-xs",
              STATUS_TONE[result.status],
            )}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {statusLabel[result.status]}
          </span>
        ) : null}
      </header>

      {result.summary.length > 0 ? (
        <ul className="mt-2 grid gap-0.5 text-sm" data-delegate-summary="">
          {result.summary.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- summary lines can repeat and never reorder
            <li key={index} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : view.resultInThread ? (
        <p className="mt-2 text-muted-foreground text-sm">
          <T>The result is too long to show here; open the thread to read it.</T>
        </p>
      ) : null}

      {result.choices ? <DelegateChoiceCard result={result} index={index} /> : null}

      <footer className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {showBody ? (
          <button
            type="button"
            aria-expanded={expanded}
            data-scroll-anchor-ignore
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {expanded ? <T>Hide full result</T> : <T>Show full result</T>}
            <ChevronDownIcon
              className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
            />
          </button>
        ) : null}
        {result.prUrl ? (
          <a
            href={result.prUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
          >
            <ExternalLinkIcon className="size-3.5" />
            {view.prNumber ? gt("PR #{number}", { number: view.prNumber }) : gt("Pull request")}
          </a>
        ) : null}
        {view.shortSha ? <code className="text-muted-foreground">{view.shortSha}</code> : null}
        {childThreadId ? (
          <button
            type="button"
            onClick={() =>
              ctx.onOpenThread(ThreadId.make(childThreadId), ctx.activeThreadEnvironmentId)
            }
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
          >
            <MessagesSquareIcon className="size-3.5" />
            <T>Open thread</T>
          </button>
        ) : null}
      </footer>

      {bodyMounted ? (
        <div
          hidden={!expanded}
          className={cn(
            "mt-2 border-border/60 border-t pt-2",
            !ctx.findActive && "max-h-96 overflow-auto",
          )}
          data-thread-find-text="true"
        >
          <ChatMarkdown
            text={result.body ?? ""}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            skills={ctx.skills}
            lineBreaks
            parseRawHtml={false}
          />
        </div>
      ) : null}
    </article>
  );
}

/**
 * A child's offer of options as a lettered choice card; a pick sends the question and the label
 * shown in the background. It reads as answered once that pick is in the chat, and closed once a newer
 * offer replaces it or its child thread took a newer turn, so a stale offer takes no clicks.
 */
function DelegateChoiceCard({
  result,
  index: resultIndex,
}: {
  readonly result: DelegateResult;
  readonly index: number;
}) {
  const ctx = use(TimelineRowCtx);
  const later = use(LaterMessagesCtx);
  const choice = useCardTap(later.messageId, resultIndex);
  const { chosen, tap } = choice;
  const child = useQuietThreadShell(
    result.childThreadId === null
      ? null
      : scopeThreadRef(ctx.activeThreadEnvironmentId, ThreadId.make(result.childThreadId)),
  );
  const send = ctx.onSendAppMessage;
  const choices = result.choices;
  if (choices === null) return null;
  const state = delegateChoiceState(
    choices.options,
    (option) => delegateChoiceMessage(choices, option),
    later.userMessages,
    later.superseded,
    childTookNewerTurn(later.offeredAt, child?.latestRun?.requestedAt),
  );
  const picked = chosen === null ? undefined : choices.options[chosen];
  const shown =
    chosen !== null && picked !== undefined
      ? { kind: "answered" as const, index: chosen, label: picked.label }
      : state;
  const pick = (index: number) => {
    const option = choices.options[index];
    if (option === undefined || shown.kind !== "open") return;
    void tap(
      index,
      cardTapText({
        choice: option.label,
        card: choices.question,
        threadId: result.childThreadId ?? undefined,
      }),
    );
  };
  return (
    <div className="mt-2" data-delegate-choices="">
      <ChoiceCard
        question={choices.question}
        options={choices.options}
        state={shown}
        disabled={send === undefined}
        onPick={send === undefined ? undefined : pick}
      />
      <ChoiceLine label={picked?.label} choice={choice} />
    </div>
  );
}
