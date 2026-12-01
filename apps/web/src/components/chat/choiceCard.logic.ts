import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
  UserInputAttachmentAnswerPayload,
} from "@t3tools/contracts";
import { getQuestionAnswerText } from "@t3tools/client-runtime/work-log/user-input";

/** One row of a choice card: a lettered option with an optional one-line description. */
export interface ChoiceCardOption {
  readonly label: string;
  readonly description?: string | undefined;
}

/**
 * Where a question card stands: still open, answered (it shrinks to the question plus the
 * chosen option), or closed (superseded or expired before anyone answered it).
 */
export type ChoiceCardState =
  | { readonly kind: "open" }
  | {
      readonly kind: "answered";
      /** Index of the chosen option, or null for a typed answer that matches none of them. */
      readonly index: number | null;
      readonly label: string;
      readonly description?: string | undefined;
    }
  | { readonly kind: "closed"; readonly reason?: ChoiceClosedReason | undefined };

/**
 * Why an offer closed unanswered here: its run ended, a newer turn moved on or the server timed it
 * out ("expired"), or it was settled somewhere else, such as another window or its own thread.
 */
export type ChoiceClosedReason = "expired" | "answered_elsewhere";

/** The reason for a request that is no longer pending, or null while it still is. */
export function closedReasonForRequest(
  status: OrchestrationV2RuntimeRequest["status"] | undefined,
): ChoiceClosedReason | null {
  switch (status) {
    case "resolved":
      return "answered_elsewhere";
    case "expired":
    case "cancelled":
      return "expired";
    default:
      return null;
  }
}

/**
 * Why the composer's pending question can no longer be answered, or null while it can: its run
 * ended without a way to resume it, or the thread started a newer turn after it was asked.
 */
export function pendingChoiceClosedReason(input: {
  readonly responseCapability: OrchestrationV2RuntimeRequest["responseCapability"]["type"];
  readonly createdAt: string;
  readonly latestRunStartedAt: string | null | undefined;
}): ChoiceClosedReason | null {
  if (input.responseCapability === "not_resumable") return "expired";
  const asked = Date.parse(input.createdAt);
  const latest = Date.parse(input.latestRunStartedAt ?? "");
  return Number.isFinite(asked) && Number.isFinite(latest) && latest > asked ? "expired" : null;
}

/** A, B, C… then AA, AB… past Z, so even a long option list keeps a unique badge. */
export function choiceLetter(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let letters = "";
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

/** The option index a typed letter picks (a → 0), or null for any other key. */
export function choiceIndexForKey(key: string, optionCount: number): number | null {
  if (key.length !== 1) return null;
  const code = key.toUpperCase().charCodeAt(0) - 65;
  return code >= 0 && code < Math.min(optionCount, 26) ? code : null;
}

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The answered state for a question, matching the stored answer back to its option. */
export function answeredChoice(
  options: ReadonlyArray<ChoiceCardOption & { readonly value?: string | undefined }>,
  answerText: string,
): Extract<ChoiceCardState, { kind: "answered" }> {
  const wanted = norm(answerText);
  const index = options.findIndex(
    (option) => norm(option.value ?? option.label) === wanted || norm(option.label) === wanted,
  );
  const option = index === -1 ? undefined : options[index];
  return option
    ? { kind: "answered", index, label: option.label, description: option.description }
    : { kind: "answered", index: null, label: answerText.trim() };
}

const OPEN_ITEM_STATUSES: ReadonlySet<OrchestrationV2TurnItem["status"]> = new Set([
  "idle",
  "pending",
  "running",
  "waiting",
]);

export interface QuestionCard {
  readonly id: string;
  readonly question: string;
  readonly options: ReadonlyArray<ChoiceCardOption>;
  readonly state: ChoiceCardState;
}

/**
 * Cards for an agent's question in the transcript, or null where the plain work row fits better:
 * a question still waiting (the composer holds the live card), multi-select, or with no options.
 * Message-mode questions stay answerable after their turn ends, so they read as closed only once
 * their request is no longer pending.
 */
export function questionCardsFor(
  item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
  requestStatus?: OrchestrationV2RuntimeRequest["status"] | undefined,
): ReadonlyArray<QuestionCard> | null {
  if (item.questions.length === 0) return null;
  if (item.questions.some((question) => question.options.length === 0 || question.multiSelect)) {
    return null;
  }
  const answer = item.questionAnswer;
  const requestReason = closedReasonForRequest(requestStatus);
  if (answer === undefined) {
    const stillOpen =
      requestStatus === "pending" ||
      (requestReason === null &&
        (OPEN_ITEM_STATUSES.has(item.status) || item.responseMode === "message"));
    if (stillOpen) return null;
    const state = { kind: "closed" as const, reason: requestReason ?? ("expired" as const) };
    return item.questions.map((question) => ({ ...cardBase(question), state }));
  }
  return item.questions.map((question) => {
    const text = answerTextFor(answer, question.id);
    return {
      ...cardBase(question),
      state: text
        ? answeredChoice(question.options, text)
        : { kind: "closed", reason: "answered_elsewhere" },
    };
  });
}

function cardBase(question: OrchestrationV2UserInputQuestion) {
  return {
    id: question.id,
    question: question.question,
    options: question.options.map((option) => ({
      label: option.label,
      description: option.description,
    })),
  };
}

function answerTextFor(answer: UserInputAttachmentAnswerPayload, questionId: string): string {
  const text = getQuestionAnswerText(answer.answers[questionId]);
  if (text) return text;
  return (answer.attachmentsByQuestionId[questionId] ?? []).map((file) => file.name).join(", ");
}

/**
 * The state of a lead-chat choice offer: answered once that option's reply is in the chat; closed
 * once a newer offer supersedes it ("expired") or its own thread took a newer turn ("answered
 * elsewhere"); and otherwise still open, however much else was said since.
 */
export function delegateChoiceState(
  options: ReadonlyArray<ChoiceCardOption>,
  replyFor: (option: ChoiceCardOption) => string,
  laterUserMessages: ReadonlyArray<string>,
  superseded: boolean,
  childMovedOn = false,
): ChoiceCardState {
  for (const message of laterUserMessages) {
    const index = options.findIndex((option) => norm(replyFor(option)) === norm(message));
    if (index !== -1) {
      const option = options[index]!;
      return { kind: "answered", index, label: option.label, description: option.description };
    }
  }
  if (superseded) return { kind: "closed", reason: "expired" };
  return childMovedOn ? { kind: "closed", reason: "answered_elsewhere" } : { kind: "open" };
}

/** Whether a child thread started a turn after its offer arrived, so the offer is stale. */
export function childTookNewerTurn(
  offeredAt: string,
  childLatestRunRequestedAt: string | null | undefined,
): boolean {
  const offered = Date.parse(offeredAt);
  const latest = Date.parse(childLatestRunRequestedAt ?? "");
  return Number.isFinite(offered) && Number.isFinite(latest) && latest > offered;
}
