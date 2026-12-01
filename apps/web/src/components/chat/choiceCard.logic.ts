import type {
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
  | { readonly kind: "closed" };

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
 * Message-mode questions stay answerable after their turn ends, so they never read as closed.
 */
export function questionCardsFor(
  item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
): ReadonlyArray<QuestionCard> | null {
  if (item.questions.length === 0) return null;
  if (item.questions.some((question) => question.options.length === 0 || question.multiSelect)) {
    return null;
  }
  const answer = item.questionAnswer;
  if (answer === undefined) {
    if (OPEN_ITEM_STATUSES.has(item.status) || item.responseMode === "message") return null;
    return item.questions.map((question) => ({ ...cardBase(question), state: { kind: "closed" } }));
  }
  return item.questions.map((question) => {
    const text = answerTextFor(answer, question.id);
    return {
      ...cardBase(question),
      state: text ? answeredChoice(question.options, text) : { kind: "closed" },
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
 * The state of a lead-chat choice offer: answered once that option's reply is in the chat, closed
 * once a newer offer supersedes it, and otherwise still open, however much else was said since.
 */
export function delegateChoiceState(
  options: ReadonlyArray<ChoiceCardOption>,
  replyFor: (option: ChoiceCardOption) => string,
  laterUserMessages: ReadonlyArray<string>,
  superseded: boolean,
): ChoiceCardState {
  for (const message of laterUserMessages) {
    const index = options.findIndex((option) => norm(replyFor(option)) === norm(message));
    if (index !== -1) {
      const option = options[index]!;
      return { kind: "answered", index, label: option.label, description: option.description };
    }
  }
  return superseded ? { kind: "closed" } : { kind: "open" };
}
