import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  commandPhrase,
  holdDelay,
  LIVE_HOLD_MS,
  liveFromProjection,
  type LiveTranslate,
  type TaskLive,
  withHeld,
} from "./liveStatus";

const gt: LiveTranslate = (text, variables = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(variables[key] ?? ""));

type Item = Record<string, unknown> & { readonly type: string };

const projection = (items: ReadonlyArray<Item>, runId = "run-2") =>
  ({
    turnItems: items.map((item, ordinal) => ({
      status: "completed",
      runId,
      providerTurnId: "turn-1",
      ordinal,
      ...item,
    })),
    runs: [{ id: runId, ordinal: 2 }],
    providerTurns: [{ tokenUsage: { inputTokens: 1000, outputTokens: 200 } }],
  }) as unknown as OrchestrationV2ThreadProjection;

const command = (input: string, extra: Record<string, unknown> = {}): Item => ({
  type: "command_execution",
  input,
  ...extra,
});

const detailOf = (items: ReadonlyArray<Item>) => liveFromProjection(projection(items), gt).detail;

describe("commandPhrase", () => {
  it.each([
    ["pnpm test", "tests"],
    ["pnpm run test -- liveStatus", "tests"],
    ["pnpm --filter @t3tools/web test liveStatus", "tests"],
    ["npx vitest run apps/web", "tests"],
    ["jest --watch=false", "tests"],
    ["pnpm install", "install"],
    ["npm i lodash", "install"],
    ["yarn add react", "install"],
    ['git commit -m "fix: add vitest"', "commit"],
    ["git push -u origin fix/readable-live-status", "push"],
    ['gh pr create --title "x" --body "runs vitest"', "pull-request"],
    ["gh pr view 42", "pull-request"],
    ["pnpm run build", "build"],
    ["pnpm dist:desktop:dmg", "build"],
    ["tsc -p .", "build"],
    ["pnpm typecheck", "check"],
    ["pnpm lint", "check"],
    ["grep -rn foo src", "read"],
    ["rg useTaskLive", "read"],
    ["find . -name '*.ts'", "read"],
    ["cat package.json", "read"],
    ["sed -n 1,40p file.ts", "read"],
    ["curl -s https://api.github.com/repos/x/y", "github"],
    ["gh api repos/x/y/pulls", "github"],
    ["python3 script.py", "other"],
    ["./run-something --flag", "other"],
  ])("reads %s as %s", (input, phrase) => {
    expect(commandPhrase(input)).toBe(phrase);
  });

  it("looks past PATH exports, cd and env assignments", () => {
    expect(
      commandPhrase(
        "export PATH=~/.nvm/versions/node/v26.13.1/bin:$PATH && cd apps/web && pnpm test",
      ),
    ).toBe("tests");
    expect(commandPhrase("CI=1 FOO=bar pnpm install --frozen-lockfile")).toBe("install");
    expect(commandPhrase("cd /tmp; git status")).toBe("read");
  });
});

describe("liveFromProjection", () => {
  it("uses the agent's own description of a command", () => {
    expect(
      detailOf([command("npx vitest run x", { description: "Run the live status tests" })]),
    ).toBe("Run the live status tests");
  });

  it("strips zero-width and bidi characters from a description", () => {
    expect(
      detailOf([
        command("pnpm test", { description: "Run\u200b the \u202Etests\u202C\u2066 now\u2069" }),
      ]),
    ).toBe("Run the tests now");
    expect(detailOf([command("pnpm test", { description: "\u200b\u200f\u2067" })])).toBe(
      "Running tests",
    );
  });

  it("maps a command without a description to a plain phrase", () => {
    expect(detailOf([command("pnpm test")])).toBe("Running tests");
    expect(detailOf([command("pnpm install")])).toBe("Installing packages");
    expect(detailOf([command("git commit -m wip")])).toBe("Committing");
    expect(detailOf([command("git push")])).toBe("Pushing");
    expect(detailOf([command("gh pr create")])).toBe("Working on the PR");
    expect(detailOf([command("pnpm build")])).toBe("Building");
    expect(detailOf([command("rg foo")])).toBe("Reading code");
    expect(detailOf([command("gh api user")])).toBe("Checking GitHub");
    expect(detailOf([command("python3 do_it.py --x=1")])).toBe("Running a command");
  });

  it("never shows raw shell text, exports or paths", () => {
    const raw = [
      "export PATH=~/.nvm/versions/node/v26.13.1/bin:$PATH",
      "cd /Users/someone/project && ./scripts/thing.sh --opt",
      "FOO=1 node /abs/path/server.js",
    ];
    for (const input of raw) {
      const live = liveFromProjection(projection([command(input)]), gt);
      expect(live.detail).toBe("Running a command");
      expect(live.detail).not.toMatch(/[/$=~]/);
    }
    // A "description" that is really shell text is ignored too.
    expect(detailOf([command("pnpm test", { description: "export PATH=~/.nvm/bin:$PATH" })])).toBe(
      "Running tests",
    );
  });

  it("prefers the running plan step over the current tool", () => {
    const plan: Item = {
      type: "todo_list",
      steps: [
        { id: "1", text: "Read the code", status: "completed" },
        { id: "2", text: "Fix the mapping", status: "completed" },
        { id: "3", text: "Running tests", status: "running" },
        { id: "4", text: "Commit", status: "pending" },
        { id: "5", text: "Open the PR", status: "pending" },
      ],
    };
    const live = liveFromProjection(projection([plan, command("pnpm test")]), gt);
    expect(live.detail).toBe("Running tests · step 3/5");
    expect(live.verb).toBe("running");
    expect(live.progress).toEqual({ done: 2, total: 5 });
  });

  it("ignores a plan left over from an earlier run", () => {
    const items = projection([
      {
        type: "todo_list",
        runId: "run-1",
        steps: [{ id: "1", text: "Old step", status: "running" }],
      },
      command("pnpm build"),
    ]);
    expect(liveFromProjection(items, gt).detail).toBe("Building");
  });

  it("keeps the last tool while the agent thinks between calls in the same turn", () => {
    const live = liveFromProjection(
      projection([
        { type: "user_message" },
        command("pnpm test"),
        { type: "reasoning" },
        { type: "assistant_message", status: "completed" },
        { type: "reasoning" },
      ]),
      gt,
    );
    expect(live.verb).toBe("running");
    expect(live.detail).toBe("Running tests");
  });

  it("thinks only before the turn's first tool", () => {
    expect(
      liveFromProjection(
        projection([command("pnpm test"), { type: "user_message" }, { type: "reasoning" }]),
        gt,
      ).verb,
    ).toBe("thinking");
  });

  it("shows writing while the answer streams", () => {
    expect(
      liveFromProjection(
        projection([command("pnpm test"), { type: "assistant_message", status: "running" }]),
        gt,
      ).verb,
    ).toBe("writing");
  });
});

describe("holding a status", () => {
  const live = (detail: string, tokens = 0): TaskLive => ({
    verb: "running",
    detail,
    progress: null,
    runOrdinal: 1,
    tokens,
  });
  const shown = (detail: string, since: number) => ({ verb: "running" as const, detail, since });

  it("shows the first status at once", () => {
    expect(holdDelay(null, live("Running tests"), 1000)).toBe(0);
  });

  it("holds a different status until the minimum time has passed", () => {
    expect(holdDelay(shown("Running tests", 1000), live("Reading code"), 1500)).toBe(
      LIVE_HOLD_MS - 500,
    );
    expect(holdDelay(shown("Running tests", 1000), live("Reading code"), 1000 + LIVE_HOLD_MS)).toBe(
      0,
    );
    expect(holdDelay(shown("Running tests", 0), live("Reading code"), 60_000)).toBe(0);
  });

  it("does not restart the clock while the status stays the same", () => {
    expect(holdDelay(shown("Running tests", 0), live("Running tests", 9), 100)).toBeNull();
  });

  it("treats a new verb with the same words as a change", () => {
    expect(
      holdDelay(shown("Running tests", 0), { verb: "thinking", detail: "Running tests" }, 100),
    ).toBe(LIVE_HOLD_MS - 100);
  });

  it("keeps the held words while the numbers update", () => {
    const held = withHeld(live("Reading code", 50), shown("Running tests", 0));
    expect(held.detail).toBe("Running tests");
    expect(held.tokens).toBe(50);
    expect(withHeld(live("Reading code"), null).detail).toBe("Reading code");
  });
});
