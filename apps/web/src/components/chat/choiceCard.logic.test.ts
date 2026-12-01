import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  answeredChoice,
  choiceIndexForKey,
  choiceLetter,
  delegateChoiceState,
  questionCardsFor,
} from "./choiceCard.logic";

type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

const OPTIONS = [
  { label: "Vercel", description: "Deploy from main and add a CNAME." },
  { label: "Hostinger", description: "Upload the build to hPanel." },
];

const item = (overrides: Partial<QuestionItem> = {}): QuestionItem =>
  ({
    type: "user_input_request",
    status: "completed",
    requestId: "req-1",
    questions: [
      {
        id: "host",
        header: "Host",
        question: "Where should I host app.pxlvzn.in?",
        options: OPTIONS,
      },
    ],
    ...overrides,
  }) as unknown as QuestionItem;

const answer = (value: unknown) => ({
  requestId: "req-1",
  questionTextById: { host: "Where should I host app.pxlvzn.in?" },
  answers: { host: value },
  attachmentsByQuestionId: {},
});

describe("choiceLetter", () => {
  it("letters options A, B, C… and keeps going past Z", () => {
    expect([0, 1, 2, 25].map(choiceLetter)).toEqual(["A", "B", "C", "Z"]);
    expect(choiceLetter(26)).toBe("AA");
    expect(choiceLetter(27)).toBe("AB");
  });
});

describe("choiceIndexForKey", () => {
  it("maps a typed letter to its option, either case", () => {
    expect(choiceIndexForKey("a", 3)).toBe(0);
    expect(choiceIndexForKey("C", 3)).toBe(2);
  });

  it("ignores letters past the last option and other keys", () => {
    expect(choiceIndexForKey("d", 3)).toBeNull();
    expect(choiceIndexForKey("1", 3)).toBeNull();
    expect(choiceIndexForKey("Enter", 3)).toBeNull();
  });
});

describe("answeredChoice", () => {
  it("matches the stored answer back to its lettered option", () => {
    expect(answeredChoice(OPTIONS, " hostinger ")).toEqual({
      kind: "answered",
      index: 1,
      label: "Hostinger",
      description: "Upload the build to hPanel.",
    });
  });

  it("keeps a typed answer that matches no option, without a letter", () => {
    expect(answeredChoice(OPTIONS, "Netlify please")).toEqual({
      kind: "answered",
      index: null,
      label: "Netlify please",
    });
  });
});

describe("questionCardsFor", () => {
  it("leaves a question that is still waiting to the composer's live card", () => {
    expect(questionCardsFor(item({ status: "waiting" }))).toBeNull();
    expect(questionCardsFor(item({ status: "pending" }))).toBeNull();
  });

  it("shrinks an answered question to the question plus the chosen option", () => {
    const cards = questionCardsFor(item({ questionAnswer: answer("Vercel") }));
    expect(cards).toEqual([
      {
        id: "host",
        question: "Where should I host app.pxlvzn.in?",
        options: OPTIONS,
        state: {
          kind: "answered",
          index: 0,
          label: "Vercel",
          description: "Deploy from main and add a CNAME.",
        },
      },
    ]);
  });

  it("closes a question that ended unanswered", () => {
    expect(questionCardsFor(item({ status: "cancelled" }))?.[0]?.state).toEqual({
      kind: "closed",
    });
    expect(questionCardsFor(item({ status: "completed" }))?.[0]?.state).toEqual({
      kind: "closed",
    });
  });

  it("never closes a message-mode question, which stays answerable after its turn", () => {
    expect(questionCardsFor(item({ status: "completed", responseMode: "message" }))).toBeNull();
  });

  it("keeps the plain row for multi-select and option-less questions", () => {
    const base = item().questions[0]!;
    expect(questionCardsFor(item({ questions: [{ ...base, multiSelect: true }] }))).toBeNull();
    expect(questionCardsFor(item({ questions: [{ ...base, options: [] }] }))).toBeNull();
  });
});

describe("delegateChoiceState", () => {
  const options = [{ label: "Retry later" }, { label: "Build locally" }];
  const reply = (option: { label: string }) => `What next? ${option.label}`;

  it("stays open while other messages are sent, until it is answered or superseded", () => {
    expect(delegateChoiceState(options, reply, [], false)).toEqual({ kind: "open" });
    expect(delegateChoiceState(options, reply, ["do something else"], false)).toEqual({
      kind: "open",
    });
  });

  it("reads as answered once that option's reply is in the chat", () => {
    expect(
      delegateChoiceState(options, reply, ["thanks", "What next? Build locally"], true),
    ).toMatchObject({ kind: "answered", index: 1, label: "Build locally" });
  });

  it("closes once a newer offer supersedes it", () => {
    expect(delegateChoiceState(options, reply, ["do something else"], true)).toEqual({
      kind: "closed",
    });
  });
});
