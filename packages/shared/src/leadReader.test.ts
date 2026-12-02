import { describe, expect, it } from "vite-plus/test";

import { leadBlocksToMarkdown } from "./leadBlocks.ts";
import { LEAD_CARD_FIELDS, LEAD_CARD_LIMITS as L, decodeLeadCard } from "./leadCards.ts";
import { leadReplyText, readLeadReply } from "./leadReader.ts";
import { REAL_LEAD_BLOCKS } from "./leadReader.fixture.ts";
import { stopIfStuck } from "./stopIfStuck.ts";

const fence = (body: unknown, name = "vzn-card") =>
  `\`\`\`${name}\n${typeof body === "string" ? body : JSON.stringify(body)}\n\`\`\``;
const only = (body: unknown, name?: string) => readLeadReply(fence(body, name)).parts[0]!;
const card = (body: unknown) => {
  const part = only(body);
  return part.kind === "card" ? part.card : null;
};
const issues = (body: unknown) => readLeadReply(fence(body)).issues.join("; ");

const GOOD: Readonly<Record<string, Record<string, unknown>>> = {
  handoff: { type: "handoff", items: [{ agent: "bob", task: "Fix it", threadId: "t" }] },
  done: { type: "done", threadId: "t", result: "Fixed.", pr: "https://github.com/o/r/pull/5" },
  needs_you: { type: "needs_you", threadId: "t", question: "Merge?", options: ["Yes", "No"] },
  stat: { type: "stat", title: "Today", items: [{ label: "PRs", value: "3" }] },
  report: { type: "report", title: "Audit", summary: "Clear.", path: "reports/a.md" },
  review: { type: "review", reviewer: "thanos", verdict: "approve", summary: "Safe.", high: 0 },
  release: { type: "release", version: "1.2.0", state: "draft", summary: "Ready.", changes: ["A"] },
  screenshots: { type: "screenshots", items: [{ label: "Home", path: "a.png" }] },
};

/** Nothing the chat would draw as code, or as an action the agent did not offer. */
function expectTidy(text: string) {
  const reply = readLeadReply(text);
  for (const part of reply.parts) {
    if (part.kind === "text") expect(part.text).not.toMatch(/vzn-(?:card|status)/);
    if (part.kind === "card") {
      const { card } = part;
      const written =
        card.type === "needs_you"
          ? { ...card, options: [...card.options, ...(card.moreOptions ?? [])] }
          : card;
      expect(decodeLeadCard(written)).toEqual(card);
    }
    const words =
      part.kind === "fallback"
        ? part.lines
        : part.kind === "card" || part.kind === "status"
          ? part.more
          : [];
    for (const words_ of words) {
      expect(words_).not.toMatch(/[<>\r\n]/);
      expect(words_).not.toMatch(/"\s*:\s*["{[]/);
    }
  }
  expect(leadBlocksToMarkdown(text)).not.toMatch(/vzn-(?:card|status)|^```/m);
  return reply;
}

describe("real blocks", () => {
  it("never shows one as code", () => {
    for (const block of REAL_LEAD_BLOCKS) {
      const reply = expectTidy(`Before\n\n${block.text}\n\nAfter`);
      expect(leadReplyText(reply)).toBe("Before\n\nAfter");
      expect(reply.parts[1]?.kind, block.text).toBe(block.kind);
    }
  });
});

describe("every card type", () => {
  it("reads unchanged, without an issue, and covers the schema", () => {
    expect(Object.keys(GOOD)).toEqual(Object.keys(LEAD_CARD_FIELDS));
    for (const body of Object.values(GOOD)) {
      expect(card(body)).toEqual(body);
      expect(issues(body)).toBe("");
    }
  });

  it("works without a thread id", () => {
    for (const body of Object.values(GOOD)) {
      const { threadId: _, ...rest } = body;
      expect(card(rest)?.type).toBe(body.type);
    }
  });

  it("cuts long text to its limit and keeps the whole of it readable", () => {
    const limits: ReadonlyArray<readonly [string, string, number]> = [
      ["done", "result", L.done.result],
      ["needs_you", "question", L.needs_you.question],
      ["stat", "title", L.stat.title],
      ["report", "title", L.report.title],
      ["report", "summary", L.report.summary],
      ["review", "reviewer", L.review.reviewer],
      ["review", "summary", L.review.summary],
      ["release", "summary", L.release.summary],
      ["screenshots", "title", L.screenshots.title],
    ];
    for (const [type, field, max] of limits) {
      const exact = "x".repeat(max);
      expect(card({ ...GOOD[type], [field]: exact })).toMatchObject({ [field]: exact });
      const long = "y".repeat(max + 1);
      const part = only({ ...GOOD[type], [field]: long });
      if (part.kind !== "card") throw new Error(`${type}.${field}`);
      expect(part.card).toMatchObject({ [field]: `${"y".repeat(max - 1)}…` });
      expect(part.more).toEqual([long]);
      expect(issues({ ...GOOD[type], [field]: long })).toContain(`"${field}" is over ${max}`);
    }
  });

  it("cuts long text in rows", () => {
    const rows: ReadonlyArray<readonly [string, string, number]> = [
      ["handoff", "agent", L.handoff.agent],
      ["handoff", "task", L.handoff.task],
      ["stat", "label", L.stat.label],
      ["stat", "value", L.stat.value],
      ["screenshots", "label", L.screenshots.label],
    ];
    for (const [type, field, max] of rows) {
      const [item] = GOOD[type]!.items as ReadonlyArray<object>;
      const long = "z".repeat(max + 1);
      const part = only({ ...GOOD[type], items: [{ ...item, [field]: long }] });
      if (part.kind !== "card") throw new Error(`${type}.${field}`);
      expect(part.more).toEqual([long]);
    }
  });

  it("keeps extra rows as words", () => {
    for (const [type, max] of [
      ["handoff", L.handoff.items],
      ["stat", L.stat.items],
      ["screenshots", L.screenshots.items],
    ] as const) {
      const [item] = GOOD[type]!.items as ReadonlyArray<object>;
      const field = type === "handoff" ? "task" : "label";
      const items = Array.from({ length: max + 2 }, (_, n) => ({ ...item, [field]: `Row ${n}` }));
      const part = only({ ...GOOD[type], items });
      if (part.kind !== "card") throw new Error(type);
      expect(part.card).toMatchObject({ items: items.slice(0, max) });
      expect(part.more.join()).toContain(`Row ${max + 1}`);
    }
    const changes = Array.from({ length: L.release.changes + 1 }, (_, n) => `Change ${n}`);
    const part = only({ ...GOOD.release, changes });
    expect(part).toMatchObject({ kind: "card", more: [`Change ${L.release.changes}`] });
  });

  it("never offers a button with words the agent did not write", () => {
    const long = "o".repeat(L.needs_you.option + 1);
    for (const options of [[long], ["a\nb"], ["<b>x</b>"], [1], "Yes", [], [{ label: "Y" }]]) {
      expect(only({ ...GOOD.needs_you, options }).kind).toBe("fallback");
    }
    expect(only({ ...GOOD.needs_you, options: [long, "No"] })).toMatchObject({
      kind: "card",
      card: { options: ["No"], moreOptions: [long] },
    });
    const own = only({ ...GOOD.needs_you, moreOptions: ["Delete it"] });
    expect(own).toMatchObject({ kind: "card", more: ["MoreOptions: Delete it"] });
    expect(own).not.toHaveProperty("card.moreOptions");
  });

  it("shows a review without a clear verdict as a review, never as an approval", () => {
    for (const body of [
      { ...GOOD.review, verdict: "approved" },
      { ...GOOD.review, verdict: undefined },
      { ...GOOD.review, verdict: 1 },
      { ...GOOD.review, High: 2 },
      { ...GOOD.review, high: "two" },
      { ...GOOD.review, high: -1 },
      { ...GOOD.review, high: null },
      { ...GOOD.review, medium: null },
    ]) {
      const part = only(body);
      if (part.kind !== "card") throw new Error(JSON.stringify(body));
      expect(part.card).not.toHaveProperty("verdict");
      expect(part.card).toMatchObject({ reviewer: "thanos", summary: "Safe." });
    }
    expect(only({ ...GOOD.review, High: 2 })).toMatchObject({
      more: ["High: 2", "Verdict: approve"],
    });
    expect(card({ ...GOOD.review, high: "0" })).toEqual(GOOD.review);
  });

  it("caps cards and status blocks in one reply", () => {
    const reply = readLeadReply(Array.from({ length: 8 }, () => fence(GOOD.done)).join("\n"));
    expect(reply.parts.map((part) => part.kind).filter((kind) => kind === "card")).toHaveLength(
      L.cardsPerReply,
    );
    expect(reply.parts.filter((part) => part.kind === "fallback")).toHaveLength(2);
    expect(reply.issues).toContain(`a reply takes at most ${L.cardsPerReply} cards`);
  });
});

describe("repairs", () => {
  it("reads JSON written by hand", () => {
    for (const text of [
      '{"type":"done","result":"ok",}',
      '{\n  "type": "done",\n  "result": "ok"\n}',
      '{"type":"Done","result":" ok "}',
      '{"type":"done","result":"ok","mood":null}',
      'json\n{"type":"done","result":"ok"}',
    ]) {
      expect(card(text), text).toEqual({ type: "done", result: "ok" });
    }
    expect(card('{"type":"done","result":"one\ntwo"}')).toEqual({
      type: "done",
      result: "one two",
    });
  });

  it("ignores a field it does not know, keeping its words", () => {
    expect(only({ ...GOOD.done, mood: "great" })).toMatchObject({
      kind: "card",
      card: GOOD.done,
      more: ["Mood: great"],
    });
  });

  it("reads several cards in one block, and cards in a list", () => {
    for (const text of [
      `${JSON.stringify(GOOD.done)}\n${JSON.stringify(GOOD.stat)}`,
      JSON.stringify([GOOD.done, GOOD.stat]),
    ]) {
      expect(readLeadReply(fence(text)).parts.map((part) => part.kind)).toEqual(["card", "card"]);
    }
  });

  it("finds a block however its fence is written", () => {
    const body = JSON.stringify(GOOD.done);
    for (const text of [
      `\`\`\`vzn-card ${body}\`\`\``,
      `\`\`\`vzn-card\n${body}\`\`\``,
      `~~~vzn-card\n${body}\n~~~`,
      `\`\`\`\`vzn-card\n${body}\n\`\`\`\``,
      `\`\`\`vzn-card\r\n${body}\r\n\`\`\`\r\n`,
      `\`\`\`vzn-card\n${body}`,
    ]) {
      expect(
        readLeadReply(text).parts.some((part) => part.kind === "card"),
        text,
      ).toBe(true);
    }
  });

  it("shows a quoted or list-nested card as words, never with a button", () => {
    const ask = JSON.stringify(GOOD.needs_you);
    const nest = (prefix: string, next: string) =>
      [`${prefix}\`\`\`vzn-card`, `${next}${ask}`, `${next}\`\`\``].join("\n");
    for (const text of [
      nest("> ", "> "),
      nest(">", ">"),
      nest("> > ", "> > "),
      nest("- > ", "  > "),
      nest("> - ", ">   "),
      nest("- ", "  "),
      nest("* ", "  "),
      nest("1. ", "   "),
      `- Item\n\n${nest("  ", "  ")}`,
      `> \`\`\`vzn-card\n> ${ask}`,
      `> \`\`\`vzn-card ${ask}\n> more \`\`\`vzn-card ${ask}`,
      `- \`\`\`vzn-card ${ask}\`\`\`vzn-card ${ask}\`\`\``,
      `> They wrote: \`\`\`vzn-card ${ask}\`\`\``,
    ]) {
      const { parts } = readLeadReply(text);
      expect(
        parts.filter((part) => part.kind === "card"),
        text,
      ).toEqual([]);
      const shown = JSON.stringify(parts);
      expect(shown, text).toContain("Merge?");
      expect(shown, text).not.toMatch(/vzn-card|\\"options/);
    }
    // After the quote ends the agent's own card works again.
    const own = readLeadReply(`> \`\`\`vzn-card\n> ${ask}\n\n${fence(GOOD.done)}`);
    expect(own.parts.flatMap((part) => (part.kind === "card" ? [part.card.type] : []))).toEqual([
      "done",
    ]);
    // A quoted or listed code example stays code.
    for (const text of [
      `> \`\`\`\`md\n> \`\`\`vzn-card\n> ${ask}\n> \`\`\`\n> \`\`\`\``,
      `- \`\`\`\`md\n  \`\`\`vzn-card\n  ${ask}\n  \`\`\`\n  \`\`\`\``,
      `\`\`\`\`md\n> \`\`\`\`\n${fence(GOOD.needs_you)}\n\`\`\`\``,
    ]) {
      expect(readLeadReply(text).parts, text).toEqual([{ kind: "text", text }]);
    }
  });

  it("shows a misnamed block as words", () => {
    const body = JSON.stringify(GOOD.done);
    for (const name of [
      "vzn-cards",
      "VZN-Card",
      "vzn_card",
      "vzncard",
      "vzn card",
      "json vzn-card",
      "{vzn-card}",
      ".vzn-card",
      "json",
      "JSON",
      "",
    ]) {
      const { parts, issues } = readLeadReply(`Hi\n\n${fence(body, name)}\n\nBye`);
      expect(
        parts.map((part) => part.kind),
        name,
      ).toEqual(["text", "fallback", "text"]);
      expect(JSON.stringify(parts)).toContain("Fixed.");
      expect(JSON.stringify(parts)).not.toMatch(/```|vzn|result/i);
      expect(issues.length, name).toBeGreaterThan(0);
    }
    for (const text of [
      `Here: ${fence(body)}`,
      `Here it is: \`\`\`vzn-card ${body}\`\`\``,
      body,
      JSON.stringify(GOOD.done, null, 2),
    ]) {
      const { parts } = readLeadReply(text);
      expect(JSON.stringify(parts.at(-1)), text).toContain("Fixed.");
      expect(parts.at(-1)?.kind, text).toBe("fallback");
      expect(JSON.stringify(parts), text).not.toMatch(/```|vzn|result/);
    }
  });

  it("leaves JSON and code the user asked for alone", () => {
    for (const text of [
      fence({ type: "done" }, "json"),
      fence({ type: "button", label: "Save" }, "json"),
      fence({ type: "done", result: "ok", id: 7 }, "json"),
      fence([GOOD.done], "json"),
      fence(GOOD.done, "ts"),
      fence({ type: "object", properties: {} }, ""),
      '{"name":"x","type":"module"}',
      `The type is {"type":"done","result":"ok"} in the docs.`,
      "Write a ```vzn-card``` block, or ```vzn-status``` for a list.",
      fence({ question: "Q", options: [{ label: "A" }] }, "vzn-choices"),
    ]) {
      expect(readLeadReply(text).parts, text).toEqual([{ kind: "text", text }]);
    }
  });

  it("strips what is left of JSON it had to guess", () => {
    const left = [
      `{"type":"handoff","items":[{"agent":"bob","task":x"}]}`,
      `{"type":"handoff","items":[{"agent":"bob","task""x"{}]}`,
      `{"type":"done","result":null,,"note"`,
      `{"type":"done" "result":"It {works}" ]]`,
    ];
    for (const body of left) {
      const part = only(body);
      if (part.kind !== "fallback") throw new Error(body);
      for (const words of part.lines) {
        expect(words, body).not.toMatch(/[{}[\]"`]|null/);
        expect(words, body).toMatch(/[\p{L}\p{N}]/u);
      }
    }
    expect(only(left[0])).toMatchObject({ lines: ["bob · x"] });
    // Valid JSON keeps brackets someone typed on purpose.
    expect(card({ type: "done", result: "Fixed {id} [1]" })).toMatchObject({
      result: "Fixed {id} [1]",
    });
  });

  it("leaves a quoted example in an ordinary code block alone", () => {
    const text = `\`\`\`\`md\n${fence(GOOD.done)}\n\`\`\`\``;
    expect(readLeadReply(text).parts).toEqual([{ kind: "text", text }]);
  });

  it("keeps every word of a broken block, and no guessed action", () => {
    const broken = `{"type":"done","result":"All is well,"pr":"https://github.com/o/r/pull/5"`;
    const part = only(broken);
    expect(part.kind).toBe("fallback");
    expect(JSON.stringify(part)).toContain("All is well");
    expect(only({ type: "party", title: "Hello", notes: ["a", "b"] })).toEqual({
      kind: "fallback",
      cardType: null,
      lines: ["Hello", "a", "b"],
    });
  });

  it("never repeats a bad link as a link", () => {
    for (const body of [
      { ...GOOD.done, pr: "https://evil.example/x" },
      { ...GOOD.done, link: "javascript:alert(1)" },
      { ...GOOD.review, pr: "https://evil.example/o/r/pull/1" },
      { ...GOOD.release, link: "http://github.com/o/r" },
      { ...GOOD.done, result: "", link: "https://evil.example" },
    ]) {
      expect(leadBlocksToMarkdown(fence(body))).not.toMatch(/https?:\/\/(?!github\.com)\S/);
    }
  });
});

describe("paths", () => {
  it("accepts absolute, ~ and file paths", () => {
    for (const [path, kept] of [
      ["/Users/me/space/a b/é.png", "/Users/me/space/a b/é.png"],
      ["~/space/a.png", "~/space/a.png"],
      ["file:///Users/me/a%20b.png", "/Users/me/a b.png"],
    ]) {
      expect(card({ type: "screenshots", items: [{ label: "A", path }] })).toEqual({
        type: "screenshots",
        items: [{ label: "A", path: kept }],
      });
    }
  });

  it("keeps the other images beside one it cannot show", () => {
    const good = { label: "B", path: "b.png" };
    for (const path of ["../x.png", "https://e.com/x.png", "", null, 7, {}, "x.exe"]) {
      const read = card({ type: "screenshots", items: [{ label: "A", path }, good] });
      if (read?.type !== "screenshots") throw new Error(String(path));
      expect(read.items).toHaveLength(2);
      expect(read.items[1]).toEqual(good);
    }
  });
});

describe("streaming", () => {
  it("shows a placeholder for a block at every point until it closes", () => {
    const text = `Hi\n\n${fence(GOOD.done)}`;
    for (let end = 4; end < text.length; end += 1) {
      const partial = text.slice(0, end);
      const { parts } = readLeadReply(partial, { streaming: true });
      for (const part of parts) {
        if (part.kind === "text") expect(part.text, partial).not.toMatch(/vzn|[{}]/);
        else expect(["pending", "card"]).toContain(part.kind);
      }
    }
    expect(readLeadReply(text, { streaming: true }).parts.at(-1)?.kind).toBe("card");
  });
});

describe("speed", () => {
  const body = JSON.stringify(GOOD.needs_you);
  const tick = "```";
  const CASES: Readonly<Record<string, string>> = {
    "list markers": "- ".repeat(30_000),
    "quote markers": "> ".repeat(30_000),
    "mixed markers": "> - 1. ".repeat(10_000),
    "tight quotes": ">".repeat(60_000),
    tabs: "-\t".repeat(30_000),
    spaces: `${" ".repeat(60_000)}x`,
    "spaces in JSON": `${tick}vzn-card\n{"type":${" ".repeat(60_000)}`,
    backticks: "`".repeat(60_000),
    "backtick lines": `${tick}\n`.repeat(15_000),
    "backtick runs": "``` ".repeat(15_000),
    "growing fences": Array.from({ length: 300 }, (_, n) => "`".repeat(n + 3)).join("\n"),
    "shrinking fences": Array.from({ length: 300 }, (_, n) => `${"~".repeat(303 - n)}a`).join("\n"),
    "quoted unclosed": `> ${tick}js\n`.repeat(6_000),
    "alternating quotes": `> ${tick}js\n>> ${tick}js\n`.repeat(3_000),
    "unclosed cards": `${tick}vzn-card\n{"type":"done"\n`.repeat(2_500),
    "unclosed names": `${tick}vzn-card\n`.repeat(6_000),
    "cards on one line": `${tick}vzn-card {} `.repeat(4_000),
    "closed cards": `${tick}vzn-card\n${body}\n${tick}\n`.repeat(700),
    "inline cards": `x ${tick}vzn-card {}\n`.repeat(4_000),
    "bare braces": "{\n".repeat(30_000),
    "bare types": '{"type":"done",\n'.repeat(4_000),
    "open braces": `${tick}vzn-card\n${"{[".repeat(30_000)}`,
    quotes: `${tick}vzn-card\n{${'"'.repeat(60_000)}`,
    escapes: `${tick}vzn-card\n{"a":"${"\\".repeat(60_000)}`,
    commas: `${tick}vzn-card\n[${",".repeat(60_000)}`,
    colons: `${tick}vzn-card\n{${": ".repeat(30_000)}`,
    "closing braces": `${tick}vzn-card ${`}${tick}`.repeat(15_000)}x`,
    newlines: `${tick}vzn-card\n${"\n ".repeat(30_000)}x`,
    values: `${tick}vzn-card\n${"{}".repeat(30_000)}`,
    "many vzn": "vzn-card ".repeat(7_000),
    "long link": `${tick}vzn-card\n{"type":"done","result":"a","pr":"https://${"a/pull/1".repeat(7_000)}x"}\n${tick}`,
    joiners: `${tick}vzn-card\n{"type":"done","result":"${"\u200d".repeat(50_000)}"}\n${tick}`,
  };

  it.each(Object.entries(CASES))(
    "reads a reply with %s in time that grows with its length",
    (_, text) => {
      for (const whole of [text, `${fence(GOOD.done)}\n${text}`, `${text}\n${fence(GOOD.done)}`]) {
        for (const streaming of [false, true])
          stopIfStuck(() => readLeadReply(whole, { streaming }));
        stopIfStuck(() => leadBlocksToMarkdown(whole));
      }
    },
  );

  it("reads the line that froze a chat", () => {
    for (const pairs of ["- ", "> ", "* ", "1. "]) {
      const text = `${fence(GOOD.done)}\n${pairs.repeat(200)}x`;
      expect(stopIfStuck(() => readLeadReply(text)).parts[0]?.kind).toBe("card");
    }
  });
});
