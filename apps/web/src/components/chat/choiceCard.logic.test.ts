import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  answeredChoice,
  childTookNewerTurn,
  choiceIndexForKey,
  choiceLetter,
  closedReasonForRequest,
  delegateChoiceState,
  pendingChoiceClosedReason,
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

  it("closes a question that ended unanswered, saying it expired", () => {
    expect(questionCardsFor(item({ status: "cancelled" }))?.[0]?.state).toEqual({
      kind: "closed",
      reason: "expired",
    });
    expect(questionCardsFor(item({ status: "completed" }))?.[0]?.state).toEqual({
      kind: "closed",
      reason: "expired",
    });
  });

  it("keeps a message-mode question open while its request is pending", () => {
    expect(questionCardsFor(item({ status: "completed", responseMode: "message" }))).toBeNull();
    expect(
      questionCardsFor(item({ status: "completed", responseMode: "message" }), "pending"),
    ).toBeNull();
  });

  it("closes a question whose request timed out or was settled elsewhere", () => {
    const messageMode = item({ status: "completed", responseMode: "message" });
    expect(questionCardsFor(messageMode, "expired")?.[0]?.state).toEqual({
      kind: "closed",
      reason: "expired",
    });
    expect(questionCardsFor(item({ status: "waiting" }), "resolved")?.[0]?.state).toEqual({
      kind: "closed",
      reason: "answered_elsewhere",
    });
    expect(questionCardsFor(item({ status: "waiting" }), "pending")).toBeNull();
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
      reason: "expired",
    });
  });

  it("closes as answered elsewhere once its thread took a newer turn", () => {
    expect(delegateChoiceState(options, reply, [], false, true)).toEqual({
      kind: "closed",
      reason: "answered_elsewhere",
    });
    // An answer in this chat still wins.
    expect(
      delegateChoiceState(options, reply, ["What next? Retry later"], false, true),
    ).toMatchObject({ kind: "answered", index: 0 });
  });
});

describe("stale offers", () => {
  const asked = "2026-12-01T10:00:00.000Z";

  it("names why a request is no longer pending", () => {
    expect(closedReasonForRequest("pending")).toBeNull();
    expect(closedReasonForRequest(undefined)).toBeNull();
    expect(closedReasonForRequest("expired")).toBe("expired");
    expect(closedReasonForRequest("cancelled")).toBe("expired");
    expect(closedReasonForRequest("resolved")).toBe("answered_elsewhere");
  });

  it("closes the composer's question once its run ended or a newer turn started", () => {
    const base = { createdAt: asked, latestRunStartedAt: "2026-12-01T09:59:00.000Z" };
    expect(pendingChoiceClosedReason({ ...base, responseCapability: "live" })).toBeNull();
    expect(pendingChoiceClosedReason({ ...base, responseCapability: "message" })).toBeNull();
    expect(pendingChoiceClosedReason({ ...base, responseCapability: "not_resumable" })).toBe(
      "expired",
    );
    expect(
      pendingChoiceClosedReason({
        responseCapability: "message",
        createdAt: asked,
        latestRunStartedAt: "2026-12-01T10:05:00.000Z",
      }),
    ).toBe("expired");
    expect(
      pendingChoiceClosedReason({
        responseCapability: "live",
        createdAt: asked,
        latestRunStartedAt: null,
      }),
    ).toBeNull();
  });

  it("sees a child thread's newer turn after its offer", () => {
    expect(childTookNewerTurn(asked, "2026-12-01T10:01:00.000Z")).toBe(true);
    expect(childTookNewerTurn(asked, "2026-12-01T09:00:00.000Z")).toBe(false);
    expect(childTookNewerTurn(asked, null)).toBe(false);
    expect(childTookNewerTurn("", "2026-12-01T10:01:00.000Z")).toBe(false);
  });
});
