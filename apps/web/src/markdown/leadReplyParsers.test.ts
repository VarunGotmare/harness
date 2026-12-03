import type { Element, Nodes } from "hast";
import { describe, expect, it } from "vite-plus/test";
import { readLeadReply } from "@t3tools/shared/leadReader";

import { wordsHast } from "./wordsHast";

/**
 * Compares where the card reader finds live cards with the web's Markdown renderer, with math on and
 * off, and the phone's parser. Seeded, so every run sees the same replies. LEAD_REPLY_RUNS=1 runs the
 * full set: 24,000 realistic replies and 600,000 random ones.
 */
const FULL = process.env.LEAD_REPLY_RUNS === "1";
const REALISTIC = FULL ? 24_000 : 3_000;
const RANDOM = FULL ? 600_000 : 20_000;

interface PhoneNode {
  readonly type: string;
  readonly content?: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly children?: ReadonlyArray<PhoneNode>;
}
// The phone's own parser, from its app; its types need React Native.
const PHONE_PARSER =
  "../../../mobile/node_modules/react-native-enriched-markdown/src/web/parseMarkdown.ts";
const { parseMarkdown } = (await import(
  /* @vite-ignore */ new URL(PHONE_PARSER, import.meta.url).pathname
)) as {
  readonly parseMarkdown: (
    text: string,
    flags: { readonly latexMath: boolean },
  ) => Promise<PhoneNode>;
};

const idIn = (text: string) => /card(\d+)"/.exec(text)?.[1];
const webText = (node: Nodes): string =>
  "value" in node ? node.value : "children" in node ? node.children.map(webText).join("") : "";
const phoneText = (node: PhoneNode): string =>
  (node.content ?? "") + (node.children ?? []).map(phoneText).join("");

/** The cards the web draws as a code block of the reply's own. */
function webCards(text: string, math: boolean): ReadonlySet<string> {
  const root = wordsHast(text, {
    math,
    breaks: false,
    escapeHtml: false,
    insights: false,
    extensions: {},
  });
  const ids = root.children.flatMap((node) => {
    const code = (node as Element).tagName === "pre" ? (node as Element).children[0] : undefined;
    const language = String((code as Element | undefined)?.properties?.className ?? "");
    return code !== undefined && language.includes("language-vzn-card")
      ? (idIn(webText(code)) ?? [])
      : [];
  });
  return new Set(ids);
}

async function phoneCards(text: string): Promise<ReadonlySet<string>> {
  const root = await parseMarkdown(text, { latexMath: true });
  const ids = (root.children ?? []).flatMap((node) =>
    node.type === "CodeBlock" && String(node.attributes?.language).startsWith("vzn-card")
      ? (idIn(phoneText(node)) ?? [])
      : [],
  );
  return new Set(ids);
}

const liveCards = (text: string) =>
  readLeadReply(text).parts.flatMap((part) =>
    part.kind === "card" ? (idIn(`${JSON.stringify(part.card)}"`) ?? []) : [],
  );

// A test fixture of the shared package, which the web's own types do not cover.
const { REAL_LEAD_BLOCKS } = (await import(
  /* @vite-ignore */ new URL(
    "../../../../packages/shared/src/leadReader.fixture.ts",
    import.meta.url,
  ).pathname
)) as { readonly REAL_LEAD_BLOCKS: ReadonlyArray<{ readonly text: string }> };

const withId = (block: string, id: number) =>
  block.replace(/"(?:result|question|title|summary|name)":"[^"]*/, (field) => `${field} card${id}`);

/** Cards saved from real chats that can carry an id for the comparison. */
const REAL_CARDS = REAL_LEAD_BLOCKS.map(({ text }) => text).filter(
  (block) => liveCards(withId(block, 1)).length === 1,
);

function makeReplies(start: number) {
  let seed = start;
  let cards = 0;
  const random = (max: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % max;
  };
  const pick = <A>(values: ReadonlyArray<A>): A => values[random(values.length)]!;
  const card = (indent = "", saved = false) => {
    cards += 1;
    const block =
      saved && random(2) === 0
        ? withId(pick(REAL_CARDS), cards)
        : `\`\`\`vzn-card\n{"type":"done","result":"card${cards}"}\n\`\`\``;
    return block
      .split("\n")
      .map((line) => indent + line)
      .join("\n");
  };
  /** Sometimes indented as far as Markdown allows. */
  const placed = () => card(random(7) === 0 ? " ".repeat(random(4)) : "", true);
  const realistic = () => {
    let text = "";
    for (let left = 1 + random(6); left > 0; left -= 1) {
      const section = random(3) === 0 ? placed() : pick(SECTIONS);
      // A tag that goes on to the next line can hold what follows.
      text += section + (/^<|<[^>]*$/m.test(section) ? "\n\n" : "");
      text += pick(["\n\n", "\n\n", "\n\n", "\n", "\n\n\n"]);
    }
    text += placed() + pick(["", "\n", "\n\nBye"]);
    return random(8) === 0 ? text.replaceAll("\n", "\r\n") : text;
  };
  const sentence = () => pick(SENTENCES).replaceAll("%", () => pick(TAGS));
  const odd = () => {
    let text = "";
    for (let left = 2 + random(9); left > 0; left -= 1) {
      const kind = random(5);
      if (kind === 0) text += `${card()}\n`;
      else if (kind === 1 && random(3) === 0)
        text += `${pick(["> ", "- ", "  ", "   "])}${card()}\n`;
      else if (kind === 2 && random(4) === 0) text += "```vzn-card\n";
      else if (kind === 3 && random(3) === 0) text += pick(PREFIXES) + sentence() + pick(ENDS);
      else if (kind === 4 && random(4) === 0) text += pick(PREFIXES) + pick(PIECES);
      else text += pick(PIECES);
    }
    return random(3) === 0 ? text : `${text}${card()}\n`;
  };
  /** Ordinary words about HTML, in every kind of block. */
  const tags = () => {
    let text = "";
    for (let left = 1 + random(4); left > 0; left -= 1) {
      text += pick(PREFIXES) + sentence() + pick(ENDS);
      if (random(4) === 0) text += pick(SECTIONS) + pick(ENDS);
    }
    return `${text}\n${card()}\n`;
  };
  return { realistic, odd, tags };
}

/** What ordinary replies are made of. */
const SECTIONS = [
  "Plain words here.",
  "Two lines\nof text.",
  "# Title",
  "## The <header> fix",
  "Setext\n---",
  "- a\n- b",
  "- a\n\n- b",
  "* a\n  * b\n    * c",
  "1. One\n2. Two",
  "1. One\n   ```sh\n   ls\n   ```\n2. Two",
  "3. Three\n4. Four",
  "- a\n\n  para\n- b",
  "- [ ] task\n- [x] done",
  "-\n- b",
  "1.\n2. b",
  "- ",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "| a |\n|---|\n| Promise<object> |",
  "- | a |\n  |---|\n  | b |",
  "> quote\n> more",
  "> - x\n> - y",
  "> ```\n> code\n> ```",
  "```sh\nls\n```",
  "~~~\ncode\n~~~",
  "````md\n```ts\nx\n```\n````",
  "    indented code",
  "- a\n\n      code\n- b",
  "---",
  "***",
  "<details>\n<summary>More</summary>\n\nText\n\n</details>",
  "<!-- note -->",
  "<br>",
  "Use `<div>` and ``<b>``.",
  "The <form> broke.",
  "Use <main> or <code> here.",
  "The <form> and <b> broke.",
  "- the <ul> tag",
  "<main>",
  "``<div>``",
  "\\<div>",
  "<svg/>",
  "a <s b",
  "$$ is the pid",
  "\\[WIP] thing",
  "$$\nx = 1\n$$",
  "\\[\nx\n\\]",
  "Costs $5 and $6.",
  "[link](https://a.b) **bold** _it_",
  "![img](a.png)",
  "Uses <b>bold</b> text.",
  "<kbd>K</kbd> opens it.",
  "[^1]: A note.",
  "See[^1].",
  "[a]: https://x.y",
  "✅ Done: 1.5 s → 2 s",
  "Result: a < b && c > d",
  "generic Array<string>",
  "<li>item",
  '<p align="center">hi</p>',
  "1) a\n2) b",
  "+ x\n+ y",
  "Line  \nbreak",
  "* * *",
  "a\n===",
  "Email <me@x.y>",
  "<https://x.y>",
  "<div>x</div>",
  "<b>\nx\n</b>",
  "- item <b>x",
  "Term\n: def",
  "@file path/to/x.ts:12",
  "| a | b |\n|:--|--:|\n| `x|y` | 2 |\n\n- after",
  "| a |\n|---|\n| b |\n- list",
  "    code\n- list",
  "1. a\n\n       code\n2. b",
];

const TAGS =
  "a address article aside audio b blockquote body br button caption center code dd del details dialog div dl dt em fieldset figure font footer form frameset h2 head header hr html i iframe img input kbd li link main marquee math menu nav nobr object ol option p pre q rp rt ruby s section select small span style sub summary svg table tbody td template textarea tfoot th thead title tr tt ul var video x-y PreviewPane StyleProvider ScriptTag TextareaField pre/ script/ style/ textarea/".split(
    " ",
  );
const SENTENCES = [
  "the <%> tag",
  "Use <%> or <%> here.",
  "The <%> and <%> broke.",
  "<%> broke.",
  "</%> broke.",
  "<%>",
  "</%>",
  "Uses <%>x</%> and <%>.",
  "<%>x</%>",
  "`<%>` and <%>",
  "a </%> b",
  "<% x='a' y>",
  "| <%> | b |",
  "**Next:** <%>",
];
const PREFIXES = [
  "",
  "",
  "",
  "> ",
  "- ",
  "1. ",
  "10. ",
  "- - ",
  "> - ",
  "  ",
  "   ",
  "    ",
  "# ",
  "[^1]: ",
  "[a]: ",
];
const ENDS = ["\n", "\n", "\n\n", "\n\n", "\n===\n", "\n-\n", " \n", "\n|-|-|\n"];

/** Pieces that can change what the text after them means. */
const PIECES = [
  "> ",
  "- ",
  "1. ",
  "2) ",
  "1.\n",
  "2. ",
  "  ",
  "    ",
  "\t",
  "\n",
  "\n\n",
  "text\n",
  "text",
  "[^1]: n\n",
  "[^1]: ",
  "---\n",
  "-\n",
  "<!--\n",
  "-->\n",
  "<pre>\n",
  "</pre>\n",
  "<b>\n",
  "<b x\n",
  "<b>",
  "<span>",
  "<h2>\n",
  "<button>\n",
  "<details>\n",
  "</details>\n",
  "```\n",
  "````md\n",
  "~~~\n",
  "    ```\n",
  "``` a`b\n",
  "$$\n",
  "\\[\n",
  "\\]\n",
  "\r\n",
  "\r",
  "# h\n",
  "|a|\n|-|\n",
  "-|-",
  "    -|-|\n",
  "|-|-|\n",
  "--- :::\n",
  "<frameset>x</frameset>\n",
  "<br>\n",
  "value <max_size and more\n",
  "x <ns:tag\n",
  "<! b ",
  "</ ",
  "<video\n",
  ">\n",
  " $$ x $$  \n",
  "    <pre/>\n",
  "---\ntitle: x\n---",
  "--|--\n",
  ":-|\n",
  "a | b\n",
  "**Next:**\n",
  "10. step\n",
  "<video> broke.\n",
  "Use <main> or <code> here.\n",
  "the <blockquote> tag\n",
  "<ul> or <li>\n",
  "* * *\n",
  "<?\n",
  "\\[ x \\]\n",
  "+\n",
  " - ",
  "[a]: b\n",
  "\f\n",
  "\v\n",
  "\uFEFF",
  "> <!--\n",
  "> <!X\n",
  "> ```\n",
  "- ```\n",
  "<!X\n",
  "\u00a0\n",
  "\0",
  "`",
  "``",
  "\\",
  "</li>\n",
  "<li>",
  "<table>\n",
  "<td>\n",
  "<ul>\n",
  "<section>",
  "<p>\n",
  "<svg>\n",
  "<math>\n",
  "<textarea>\n",
  "<title>\n",
  "<style>\n",
  "<script>\n",
  "<select>\n",
  "<template>\n",
  "<iframe>\n",
  "<![CDATA[\n",
  "]]>\n",
  "<a href='\n",
  "'>\n",
  "::directive{\n",
  "{%\n",
  "$",
  "~~~ vzn\n",
  ":::\n",
];

describe("cards and the chat's Markdown parsers", () => {
  it("shows the cards of a realistic reply that all parsers put at the top", async () => {
    const replies = makeReplies(51);
    let cards = 0;
    const missed: string[] = [];
    for (let run = 0; run < REALISTIC; run += 1) {
      const text = replies.realistic();
      const [web, math] = [webCards(text, false), webCards(text, true)];
      const phone = await phoneCards(text);
      // A reply shows at most six.
      const own = [...web].filter((id) => math.has(id) && phone.has(id)).slice(0, 6);
      cards += own.length;
      const live = liveCards(text);
      expect(own, JSON.stringify(text)).toEqual(expect.arrayContaining(live));
      if (live.length < own.length) missed.push(...own.filter((id) => !live.includes(id)));
    }
    expect(cards).toBeGreaterThan(REALISTIC);
    // Where parsers may differ, words are right: at most 3 cards in 10,000.
    expect(missed.length).toBeLessThanOrEqual(cards * 0.000_3);
  });

  it("builds its replies from real cards too", () => {
    expect(REAL_CARDS.length).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ["odd", RANDOM, 99],
    ["tags", RANDOM / 2, 601],
  ] as const)(
    "never shows a live card that a parser has elsewhere: %s",
    async (kind, runs, seed) => {
      const replies = makeReplies(seed);
      for (let run = 0; run < runs; run += 1) {
        const text = replies[kind]();
        const live = liveCards(text);
        if (live.length === 0) continue;
        const [web, math] = [webCards(text, false), webCards(text, true)];
        const phone = await phoneCards(text);
        const unsafe = live.filter((id) => !web.has(id) || !math.has(id) || !phone.has(id));
        expect(unsafe, JSON.stringify(text)).toEqual([]);
      }
    },
  );
});
