import { describe, expect, it } from "vite-plus/test";

import { leadBlocksToMarkdown } from "./leadBlocks.ts";
import * as cardTaps from "./cardTaps.ts";
import * as leadCards from "./leadCards.ts";
import { LEAD_CARD_FIELDS, LEAD_CARD_LIMITS as L, decodeLeadCard } from "./leadCards.ts";

import { leadReplyCards, leadReplyText, readLeadReply } from "./leadReader.ts";
import { REAL_LEAD_BLOCKS } from "./leadReader.fixture.ts";
import { checkPattern, operationCounter } from "./operationCounter.ts";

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
  update: { type: "update", kind: "fix", text: "Fixed it", agent: "bob", task: "Tidy" },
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
      `\`\`\`vzn-card\n${body}\`\`\``,
      `\`\`\`vzn-card ${body}\n\`\`\``,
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
    const own = readLeadReply(`> \`\`\`vzn-card\n> ${ask}\n> \`\`\`\n\n${fence(GOOD.done)}`);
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

  it.each([
    ["an HTML comment", "<!--\n", "\n-->"],
    ["an HTML comment with blank lines", "<!--\n\n", "\n\n-->"],
    ["<pre>", "<pre>\n", "\n</pre>"],
    ["<pre><code>", "<pre><code>\n\n", "\n\n</code></pre>"],
    ["<details>", "<details>\n<summary>Old</summary>\n\n", "\n\n</details>"],
    ["<details> in a line", "Old: <details>\n\n", "\n\n</details>"],
    ["<blockquote>", "<blockquote>\n\n", "\n\n</blockquote>"],
    ["<script>", "<script>\n", "\n</script>"],
    ["an open code block", "```\ncode\n\n", ""],
    ["a code block with an indented close", "~~~\ncode\n    ~~~\n", ""],
    ["display math", "$$\n", "\n$$"],
  ])("shows a card in %s as words", (_, before, after) => {
    const text = `${before}${fence(GOOD.needs_you).replaceAll("```", after === "" && before.startsWith("```") ? "~~~" : "```")}${after}`;
    const shown = JSON.stringify(readLeadReply(text).parts);
    expect(leadReplyCards(text)).toEqual([]);
    expect(shown).toContain("Merge?");
    expect(shown).not.toMatch(/vzn-card|\\"options/);
  });

  it("shows a card that is indented like code, or in a footnote, as words", () => {
    for (const indent of ["    ", "\t", "  \t"]) {
      for (const first of ["", "Text\n\n", "[^1]: Note\n\n"]) {
        const text = `${first}${fence(GOOD.needs_you)
          .split("\n")
          .map((row) => indent + row)
          .join("\n")}`;
        const shown = JSON.stringify(readLeadReply(text).parts);
        expect(leadReplyCards(text), text).toEqual([]);
        expect(shown, text).toContain("Merge?");
        expect(shown, text).not.toMatch(/vzn-card|\\"options/);
      }
    }
  });

  it("keeps its own cards after HTML that ended and after ordinary code", () => {
    for (const before of [
      "<!-- note -->\n\n",
      "<details>\nOld\n\n</details>\n\n",
      "Use `<details>` here.\n\n",
      "```sh\nls\n```\n",
      "1. One\n   ```sh\n   ls\n   ```\n2. Two\n\n",
      "> Quote\n",
      "| a | b |\n| - | - |\n| 1 | 2 |\n\n",
      "$$\nx\n$$\n",
    ]) {
      expect(leadReplyCards(before + fence(GOOD.done)), before).toEqual([GOOD.done]);
    }
  });

  // Each was words, though Markdown has the card at the top.
  it.each([
    "| a |\n| - |\n| b |\n\n- list\n\n",
    "The <form> broke\n\n",
    "<main>\n\n",
    "``<div>`` and \\<div>\n\n",
    "## The <header> fix\n\n",
    "| a |\n| - |\n| Promise<object> |\n\n",
    "<svg/>\n\n",
    "a <s b\n\n",
    "$$ is the pid\n\n$$ is the other\n\n",
    "\\[WIP] thing\n\n",
    "- a\n\nText\n\n   ",
    "1. a\n\n ",
    "-\n- b\n\n",
    "1.\n\n",
    "| a |\n| - |\n| b |\n- list\n\n",
    "    code\n- list\n\n",
    "- | a |\n  | - |\n\n",
    "- a\n\n      code\n- b\n\n",
  ])("shows a card after %j", (before) => {
    expect(leadReplyCards(before + fence(GOOD.done))).toEqual([GOOD.done]);
    const windows = `${before}${fence(GOOD.done)}`.replaceAll("\n", "\r\n");
    expect(leadReplyCards(windows)).toEqual([GOOD.done]);
  });

  it.each(["<b>", "<span>", "<h2>", "<section>", "<!X", "<![CDATA[", "<?"])(
    "shows a card in an open %s as words",
    (tag) => {
      expect(leadReplyCards(`${tag}\n\n${fence(GOOD.done)}`)).toEqual([]);
    },
  );

  it.each([
    "\u{feff}",
    "> <!--\n",
    "> <!X\n",
    "> ```\n",
    "- ```\n",
    "a\0\n\n",
    "a <section>\n\n",
    "$$\n~~~\n$$\n\n",
    "| a |\n| - |\n",
    "<p>\n\n<button>\n",
    "Use <main> or <code> here.\n\n",
    "The <form> and <b> broke.\n\n",
    "> the <blockquote> tag\n\n",
    "- Use <ul> or <li> here.\n\n",
    "Text\n    -|-|\n",
    "<video> broke.\n",
    "<PreviewPane> now works.\n\n",
    "<br>\nvalue <max_size and more\n\n",
    "<br>\nx <ns:tag\n\n",
    "if (x <! 3) the <div> tag\n\n",
    "a </ <div>\n\n",
    "<br>\n</ # <i>\n\n",
    "> a\n<video\n>\n",
    "$$\n $$ x $$  \ntext\n\n$$\n",
    "> text\n    <pre/>\n\n",
    "- text\n<frameset>x</frameset>\n\n",
    "title\n--- :::\nx <th/>\n\n",
    "<StyleProvider> now works.\n\n",
    "<script/>\n\n",
    "- <pre/>\n\n",
    "|a|\n|-|\n</pre>\n<span>b\n\n",
    "\u{feff}text\n",
    "text\n<a href='\n<button>\n<a href='\n[a]: b\n]]>\n",
    "text\n1. \n|a|\n|-|\n",
    "1. [^1]: -\n\n",
    "<a href='\n|a|\n|-|\n\t[^1]: n\n    <title>\n:::\n",
  ])("shows a card as words where parsers differ, after %j", (before) => {
    expect(leadReplyCards(before + fence(GOOD.done))).toEqual([]);
  });

  it("shows a card as words that is in a list which starts with what looks like a table", () => {
    const nested = fence(GOOD.done).replaceAll(/^/gm, "   ");
    expect(leadReplyCards(`1. -|-\ntext\n\n${nested}`)).toEqual([]);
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
      "vzn:card",
      "vzn.card",
      "vzn",
      "vzn-done",
      "vzn-card-done",
      "lang-vzn-card",
      "card",
      "done",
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
      `\`\`\`vzn-card ${body}\`\`\``,
      `vzn-card: ${body}`,
      `vzn-card ${body}`,
      `Here it is: \`\`\`vzn-card ${body}\`\`\``,
    ]) {
      const { parts } = readLeadReply(text);
      expect(JSON.stringify(parts.at(-1)), text).toContain("Fixed.");
      expect(parts.at(-1)?.kind, text).toBe("fallback");
      expect(JSON.stringify(parts), text).not.toMatch(/```|vzn|result/);
    }
  });

  it("leaves JSON and code the user asked for alone", () => {
    for (const text of [
      ...["json", "JSON", "", "js"].map((name) => fence(GOOD.done, name)),
      fence({ type: "stat", items: [{ label: "a", value: "1" }] }, "json"),
      JSON.stringify(GOOD.done),
      JSON.stringify(GOOD.done, null, 2),
      '{"type":"done","result":"ok"}',
      fence("type: done", "card"),
      fence("a -> b", "vzn"),
      fence({ name: "x" }, "status"),
      fence({ type: "done" }, "status"),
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

  it("strips quotes and braces around the words", () => {
    expect(readLeadReply(fence(`" ${JSON.stringify(GOOD.done)}`)).parts).toEqual([
      { kind: "card", card: GOOD.done, more: [] },
    ]);
    expect(only({ ...GOOD.done, "Res{ult": "Yes" })).toMatchObject({ more: ["Res ult: Yes"] });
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
  const CASES: Readonly<Record<string, (size: number) => string>> = {
    "list markers": (n) => "- ".repeat(n / 2),
    "quote markers": (n) => "> ".repeat(n / 2),
    "mixed markers": (n) => "> - 1. ".repeat(n / 7),
    "tight quotes": (n) => ">".repeat(n),
    "nested lists": (n) =>
      Array.from({ length: n ** 0.5 }, (_, i) => `${" ".repeat(i)}- a`).join("\n"),
    "deep quoted lines": (n) => `${"> ".repeat(19)}a\n`.repeat(n / 40),
    "blank lines in lists": (n) => `${"- ".repeat(19)}a\n${"\n".repeat(n)}`,
    lists: (n) => "- a\n".repeat(n / 4),
    tables: (n) => `${"|a".repeat(n / 4)}\n${"|-".repeat(n / 4)}\n`,
    "tables and underlines": (n) => "a|b\n-|-\n===\n".repeat(n / 12),
    "a table, then underlines": (n) => `a|b\n-|-\n${"a\n===\n".repeat(n / 6)}`,
    "table rows": (n) => "a|b\n-|-\n".repeat(n / 8),
    links: (n) => "[a](".repeat(n / 4),
    tags: (n) => "<a ".repeat(n / 3),
    "tag lines": (n) => `<a${" b=c".repeat(240)}\n`.repeat(n / 963),
    "open quotes in tags": (n) => `<a${" b='".repeat(240)}\n`.repeat(n / 963),
    "spaces in tags": (n) => `<a${" ".repeat(960)}\n`.repeat(n / 963),
    comments: (n) => "x <!-- ".repeat(n / 7),
    "HTML blocks": (n) => "<div>\n\n".repeat(n / 7),
    emphasis: (n) => "*a _b ".repeat(n / 6),
    dollars: (n) => "$$ a ".repeat(n / 5),
    "math blocks": (n) => "$$\n".repeat(n / 3),
    brackets: (n) => "\\[ \\( ".repeat(n / 6),
    footnotes: (n) => "[^a]: x\n".repeat(n / 8),
    tabs: (n) => "-\t".repeat(n / 2),
    spaces: (n) => `${" ".repeat(n)}x`,
    "spaces in JSON": (n) => `${tick}vzn-card\n{"type":${" ".repeat(n)}`,
    backticks: (n) => "`".repeat(n),
    "backtick lines": (n) => `${tick}\n`.repeat(n / 4),
    "backtick runs": (n) => "``` ".repeat(n / 4),
    "growing fences": (n) =>
      Array.from({ length: n ** 0.5 }, (_, i) => "`".repeat(i + 3)).join("\n"),
    "shrinking fences": (n) =>
      Array.from({ length: n ** 0.5 }, (_, i) => `${"~".repeat(n ** 0.5 + 3 - i)}a`).join("\n"),
    "quoted unclosed": (n) => `> ${tick}js\n`.repeat(n / 8),
    "quoted fences with a backtick": (n) => `> ${tick}a\`\n`.repeat(n / 8),
    "alternating quotes": (n) => `> ${tick}js\n>> ${tick}js\n`.repeat(n / 18),
    "unclosed cards": (n) => `${tick}vzn-card\n{"type":"done"\n`.repeat(n / 26),
    "unclosed names": (n) => `${tick}vzn-card\n`.repeat(n / 12),
    "cards on one line": (n) => `${tick}vzn-card {} `.repeat(n / 15),
    "closed cards": (n) => `${tick}vzn-card\n${body}\n${tick}\n`.repeat(n / 90),
    "inline cards": (n) => `x ${tick}vzn-card {}\n`.repeat(n / 17),
    "unclosed inline cards": (n) => `a ${tick}vzn-card {\n\n`.repeat(n / 18),
    "named braces": (n) => "vzn-card {".repeat(n / 10),
    "bare braces": (n) => "{\n".repeat(n / 2),
    "bare types": (n) => '{"type":"done",\n'.repeat(n / 16),
    "open braces": (n) => `${tick}vzn-card\n${"{[".repeat(n / 2)}`,
    quotes: (n) => `${tick}vzn-card\n{${'"'.repeat(n)}`,
    escapes: (n) => `${tick}vzn-card\n{"a":"${"\\".repeat(n)}`,
    commas: (n) => `${tick}vzn-card\n[${",".repeat(n)}`,
    "commas in text": (n) => `${tick}vzn-card\n{"type":"done","result":"a${",".repeat(n)}b`,
    "colons in text": (n) => `${tick}vzn-card\n{"type":"done","result":"a${":".repeat(n)}b`,
    colons: (n) => `${tick}vzn-card\n{${": ".repeat(n / 2)}`,
    "closing braces": (n) => `${tick}vzn-card ${`}${tick}`.repeat(n / 4)}x`,
    newlines: (n) => `${tick}vzn-card\n${"\n ".repeat(n / 2)}x`,
    values: (n) => `${tick}vzn-card\n${"{}".repeat(n / 2)}`,
    lists_in_card: (n) => `${tick}vzn-card\n[${'{"type":"done"},'.repeat(n / 16)}`,
    "many vzn": (n) => "vzn-card ".repeat(n / 9),
    "long link": (n) =>
      `${tick}vzn-card\n{"type":"done","result":"a","pr":"https://${"a/pull/1".repeat(n / 8)}x"}\n${tick}`,
    joiners: (n) => `${tick}vzn-card\n{"type":"done","result":"${"\u200d".repeat(n)}"}\n${tick}`,
  };
  // Some shapes only show next to a block that turns the reader on.
  const withCard = (text: string) => [
    `${fence(GOOD.done)}\n${text}`,
    `${text}\n${fence(GOOD.done)}`,
  ];

  const counter = operationCounter({ "./leadCards.ts": leadCards, "./cardTaps.ts": cardTaps });
  const reader = counter.load("./leadReader.ts");
  const blocks = counter.load("./leadBlocks.ts");
  const work = (text: string) =>
    counter.count(() => {
      reader.readLeadReply!(text);
      reader.readLeadReply!(text, { streaming: true });
      blocks.leadBlocksToMarkdown!(text);
    });

  // Steps are counted, not timed, so every machine gives the same answer.
  it.each(Object.entries(CASES))("does twice the work for twice the %s", (name, make) => {
    for (const at of [0, 1]) {
      const counts = [8_000, 16_000, 32_000, 64_000].map((size) => {
        const text = withCard(make(size))[at] ?? "";
        const steps = work(text);
        // A counter that lost steps would see almost none; a slow shape has too many of them.
        expect(steps, name).toBeGreaterThan(text.split("\n").length);
        expect(steps / text.length, name).toBeLessThan(400);
        return steps;
      });
      const added = counts.slice(1).map((count, index) => count - counts[index]!);
      // Twice the text adds twice as much; a square adds four times.
      for (const index of [1, 2]) {
        expect(
          added[index]! / Math.max(added[index - 1]!, 4_000),
          `${name} ${counts.join(" ")}`,
        ).toBeLessThan(2.6);
      }
    }
  });

  it("counts the same steps every time", () => {
    for (const make of Object.values(CASES)) {
      const [first, second] = [0, 1].map(() => {
        const fresh = operationCounter({ "./leadCards.ts": leadCards, "./cardTaps.ts": cardTaps });
        const { readLeadReply: read } = fresh.load("./leadReader.ts");
        return fresh.count(() => read!(make(2_000)));
      });
      expect(first).toBe(second);
    }
  });

  it("notices a slow pattern and work that grows with the square of the text", () => {
    for (const slow of [/(?:a+)+$/, /\s+$/, /[,:]+x/, /^\s*-*x/])
      expect(() => checkPattern(slow)).toThrow();
    for (const fine of [/\s+/g, /^[a-z]*$/, /a{1,20}b/, /[*+]/])
      expect(() => checkPattern(fine)).not.toThrow();
  });

  it("reads the line that froze a chat", () => {
    for (const pairs of ["- ", "> ", "* ", "1. "]) {
      const text = `${fence(GOOD.done)}\n${pairs.repeat(200)}x`;
      expect(readLeadReply(text).parts[0]?.kind).toBe("card");
      expect(work(text)).toBeLessThan(200_000);
    }
  });
});

describe("the update card and its neighbours' new fields", () => {
  const pr = "https://github.com/o/r/pull/5";
  const update = { type: "update", kind: "checks", text: "Checks running", pr };

  it("never shows raw code, however the block is written", () => {
    const body = JSON.stringify(update);
    for (const text of [
      `\`\`\`vzn-card\n${body.replaceAll('"', "'")}\n\`\`\``,
      `\`\`\`vzn-card\n${body.replaceAll('"', "\u201d")}\n\`\`\``,
      `\`\`\`vzn-card json\n${body}\n\`\`\``,
      `~~~vzn-card\n${body}\n~~~`,
      `\`\`\`vzn-card\n${body}`,
      fence({ ...update, kind: "merged" }),
      fence({ type: "review", reviewer: "a", verdict: "approve", high: -1 }),
    ]) {
      const reply = expectTidy(`Hello.\n\n${text}`);
      expect(leadReplyText(reply)).toBe("Hello.");
    }
  });

  it("keeps a reviewed commit it can read, and drops any other without the verdict", () => {
    const review = { type: "review", reviewer: "a", verdict: "approve", summary: "Safe." };
    expect(card({ ...review, head: "0A1B2C3D" })).toEqual({ ...review, head: "0a1b2c3d" });
    for (const head of ["abc", "main", "g".repeat(40), 7]) {
      expect(card({ ...review, head })).toEqual(review);
      expect(issues({ ...review, head })).toContain('"head" is not valid');
    }
  });

  it("drops all of a release's steps when one can't be read", () => {
    const release = { type: "release", version: "1.2.0", state: "progress", summary: "On it." };
    const steps = [{ id: "notes", state: "done" }];
    expect(card({ ...release, steps })).toEqual({ ...release, steps });
    expect(card({ ...release, steps: [...steps, { id: "draft", state: "broke" }] })).toEqual(
      release,
    );
  });

  it("reads as plain words on a phone", () => {
    expect(leadBlocksToMarkdown(fence(update))).toBe(`Checks running ([o/r#5](${pr}))`);
  });
});
