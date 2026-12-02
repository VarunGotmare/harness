import type { OrchestrationV2Run, OrchestrationV2TurnItem } from "@t3tools/contracts";
import { runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";
import { readLeadReply } from "@t3tools/shared/leadReader";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";

type Run = Pick<
  OrchestrationV2Run,
  | "id"
  | "ordinal"
  | "completedAt"
  | "userMessageId"
  | "providerThreadId"
  | "startedAt"
  | "status"
  | "restartContinuationOfRunId"
  | "manualContinuationOfRunId"
>;

const MAX_ISSUES = 6;

/**
 * The run whose cards the agent has yet to hear about: the one right before this run in the same
 * provider thread, so each run's cards are mentioned at most once.
 */
export function cardIssueSource(
  run: Run,
  attempts: ReadonlyArray<{ readonly runId: string }>,
  runs: ReadonlyArray<Run>,
  compactionMessageIds: () => ReadonlySet<string>,
): OrchestrationV2Run["id"] | undefined {
  if (
    run.providerThreadId === null ||
    // A resume must stay a resume, and a second attempt was told by its first.
    run.restartContinuationOfRunId !== undefined ||
    run.manualContinuationOfRunId !== undefined ||
    attempts.filter((attempt) => attempt.runId === run.id).length > 1
  )
    return undefined;
  const previous = runs.reduce<Run | undefined>(
    (latest, candidate) =>
      candidate.id !== run.id &&
      candidate.providerThreadId === run.providerThreadId &&
      candidate.startedAt !== null &&
      candidate.status !== "rolled_back" &&
      runRanAfter(run, candidate) &&
      (latest === undefined || runRanAfter(candidate, latest))
        ? candidate
        : latest,
    undefined,
  );
  return previous === undefined || compactionMessageIds().has(run.userMessageId)
    ? undefined
    : previous.id;
}

/** What the reader had to repair in a run's replies, as a short note for the agent, or "". */
export function cardIssueNote(items: ReadonlyArray<OrchestrationV2TurnItem>): string {
  const issues = [
    ...new Set(
      items.flatMap((item) => {
        const text =
          item.type === "dynamic_tool"
            ? item.status === "completed" && sentMessageFromToolItem(item)
            : item.type === "assistant_message" && !item.streaming && item.text;
        return text ? readLeadReply(text).issues : [];
      }),
    ),
  ];
  if (issues.length === 0) return "";
  const omitted = issues.length - MAX_ISSUES;
  return [
    "Note from VZN, not the user: cards in your last reply broke the card rules. VZN showed what it could, so don't post them again or mention this; write the next ones right:",
    ...issues.slice(0, MAX_ISSUES).map((issue) => `- ${issue}`),
    ...(omitted > 0 ? [`- and ${omitted} more`] : []),
  ].join("\n");
}
