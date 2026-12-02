import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { testRunArea } from "@t3tools/shared/actionCards";
import {
  checksStatus,
  deriveLiveActivity,
  groupTestRunsBySuite,
  importantChecks,
  summarizeTestRuns,
  testRunTarget,
  testRunTargetLabel,
  testRunCard,
  testRunCounts,
  testRunTitle,
  type TestRunCard,
} from "./testRuns";

const SETUP =
  "export PATH=$HOME/.nvm/versions/node/v26.13.1/bin:$HOME/.vzn-dev/toolchain/bin:$PATH";

const command = (input: string, output = "", status = "completed", exitCode = 0) =>
  ({
    type: "command_execution",
    status,
    input,
    output,
    exitCode,
  }) as unknown as OrchestrationV2TurnItem;

const todo = (steps: ReadonlyArray<{ id: string; text: string; status: string }>) =>
  ({ type: "todo_list", status: "completed", steps }) as unknown as OrchestrationV2TurnItem;

// The tests mirror gt: they fill in the {placeholders}, which is all the titles need.
const gt = (text: string, variables: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(variables[key] ?? `{${key}}`));

const card = (input: string, output = "", status = "completed", exitCode = 0): TestRunCard => {
  const found = testRunCard(command(input, output, status, exitCode));
  if (found === null) throw new Error(`not a test run: ${input}`);
  return found;
};

describe("test run status", () => {
  it("fails a run whose counts show failures even when the pipe exits 0", () => {
    const piped = card(
      `${SETUP}; cd apps/server && npx vp test run src/a.test.ts 2>&1 | tail -3`,
      "      Tests  524 passed | 1 failed (525)",
    );
    expect(piped).toMatchObject({ status: "failed", passed: 524, failed: 1, area: "Server" });
    expect(testRunTitle(piped, gt)).toBe("1 failed");
    expect(testRunCounts(piped, gt)).toBe("524 passed · 1 failed");
  });

  it("calls a clean run passed, and says where it ran", () => {
    const clean = card("cd apps/web && npx vp test run", "Tests  52 passed (52)");
    expect(clean.status).toBe("done");
    expect(testRunTitle(clean, gt)).toBe("Web tests passed");
    expect(testRunCounts(clean, gt)).toBe("52 passed");
  });

  it("names a running run and a failure without counts", () => {
    expect(testRunTitle(card("pnpm test", "", "running"), gt)).toBe("Running tests");
    expect(testRunTitle(card("pnpm test", "Error: boom", "completed", 1), gt)).toBe("Tests failed");
  });
});

describe("test counts", () => {
  it("adds up the summary of every suite one command ran", () => {
    const output = [
      "== a ==",
      " Test Files  1 passed (1)",
      "      Tests  8 passed (8)",
      "== b ==",
      " Test Files  1 failed (1)",
      "      Tests  1 failed | 8 passed (9)",
    ].join("\n");
    expect(card("pnpm test", output)).toMatchObject({ passed: 16, failed: 1, status: "failed" });
  });
});

describe("failure signals", () => {
  const piped = (output: string) => card("pnpm test 2>&1 | tail -20", output);

  it("fails bun runs that print N fail, and counts them", () => {
    expect(piped(" 12 pass\n 1 fail\nRan 13 tests across 2 files.")).toMatchObject({
      status: "failed",
      passed: 12,
      failed: 1,
    });
    expect(piped(" 13 pass\n 0 fail")).toMatchObject({ status: "done", passed: 13, failed: 0 });
  });

  it("fails go and jest runs that only print FAIL lines", () => {
    expect(piped("--- FAIL: TestParse (0.00s)\nFAIL\nFAIL\texample.com/pkg\t0.01s").status).toBe(
      "failed",
    );
    expect(piped(" FAIL  src/a.test.ts\n  ● adds").status).toBe("failed");
    expect(piped("ok  \texample.com/pkg\t0.01s").status).toBe("done");
  });

  it("fails vitest runs that end in errors without a failed count", () => {
    expect(
      piped(" Test Files  1 passed (1)\n      Tests  4 passed (4)\n     Errors  1 error"),
    ).toMatchObject({ status: "failed", passed: 4 });
    expect(piped("⎯⎯ Unhandled Errors ⎯⎯\nTypeError: x").status).toBe("failed");
    expect(piped("      Tests  4 passed (4)\n").status).toBe("done");
  });

  it("reads each item once, however often it renders", () => {
    const item = command("pnpm test", "4 passed");
    expect(testRunCard(item)).toBe(testRunCard(item));
  });
});

describe("testRunArea", () => {
  it("reads the area from cd, filters and test file paths, never from PATH setup", () => {
    expect(testRunArea(`${SETUP}; cd /Users/x/repo/apps/server && npx vp test run`)).toBe("Server");
    expect(testRunArea("pnpm test --filter=@t3tools/web")).toBe("Web");
    expect(testRunArea("npx vitest run packages/client-runtime/src/a.test.ts")).toBe(
      "Client Runtime",
    );
    expect(testRunArea(`${SETUP}; cd ../web && npx vp test run --project unit`)).toBe("Web");
    expect(testRunArea(`${SETUP} && npx vp test run --project browser`)).toBeNull();
  });
});

describe("summarizeTestRuns", () => {
  it("headlines the newest run and counts every run", () => {
    const failing = card("pnpm test", "3 passed | 1 failed");
    const fixed = card("pnpm test", "4 passed");
    expect(summarizeTestRuns([failing, fixed])).toEqual({ runs: 2, latest: fixed, status: "done" });
    expect(summarizeTestRuns([fixed, failing])?.status).toBe("failed");
    expect(summarizeTestRuns([])).toBeNull();
  });

  it("stays running while any run still runs", () => {
    expect(
      summarizeTestRuns([card("pnpm test", "", "running"), card("pnpm test", "4 passed")])?.status,
    ).toBe("running");
  });
});

describe("groupTestRunsBySuite", () => {
  it("folds repeated runs of a suite into one entry, in the order suites first ran", () => {
    const runs = [
      { id: "s1", input: "cd apps/server && pnpm test", output: "21 passed" },
      { id: "w1", input: "cd apps/web && pnpm test", output: "8 passed" },
      { id: "s2", input: "cd apps/server && pnpm test", output: "0 passed | 1 failed" },
      { id: "ls", input: "ls apps/server", output: "" },
      { id: "s3", input: "cd apps/server && pnpm test", output: "", status: "running" },
    ];
    const suites = groupTestRunsBySuite(runs, (run) =>
      testRunCard(command(run.input, run.output, run.status)),
    );
    expect(suites.map((suite) => [suite.key, suite.runs.map((run) => run.id)])).toEqual([
      ["Server\u0000", ["s1", "s2", "s3"]],
      ["Web\u0000", ["w1"]],
    ]);
  });

  it("gives a narrower re-run its own row, so it cannot hide a failed full run", () => {
    const runs = [
      { id: "full", input: "cd apps/server && pnpm test", output: "20 passed | 1 failed" },
      { id: "one", input: "cd apps/server && pnpm test src/a.test.ts", output: "3 passed" },
      { id: "one-again", input: "cd apps/server && pnpm test src/a.test.ts", output: "3 passed" },
    ];
    const suites = groupTestRunsBySuite(runs, (run) => testRunCard(command(run.input, run.output)));
    expect(suites.map((suite) => suite.runs.map((run) => run.id))).toEqual([
      ["full"],
      ["one", "one-again"],
    ]);
  });
});

describe("testRunTarget", () => {
  it("reads files, name patterns and projects after the test command, never setup or pipes", () => {
    expect(testRunTarget(`${SETUP}; cd apps/server && pnpm test 2>&1 | tail -20`)).toBe("");
    expect(testRunTarget("cd apps/web && pnpm test -- src/a/foo.test.ts --reporter dot")).toBe(
      "src/a/foo.test.ts",
    );
    expect(testRunTarget('vp test run --project browser foo.browser.test.tsx -t "folds"')).toBe(
      "--project browser foo.browser.test.tsx -t folds",
    );
    expect(testRunTarget("pytest -q tests/test_api.py -k=login")).toBe(
      "tests/test_api.py -k login",
    );
    expect(testRunTargetLabel(card("cd apps/web && pnpm test src/a/foo.test.ts"))).toBe(
      "foo.test.ts",
    );
    expect(testRunTargetLabel(card("cd apps/web && pnpm test"))).toBeNull();
  });
});

describe("checksStatus", () => {
  it("runs while any suite runs, else fails on any failing suite", () => {
    const passed = card("pnpm test", "4 passed");
    const failed = card("pnpm test", "3 passed | 1 failed");
    const running = card("pnpm test", "", "running");
    expect(checksStatus([passed, failed, running])).toBe("running");
    expect(checksStatus([passed, failed])).toBe("failed");
    expect(checksStatus([passed])).toBe("done");
    expect(checksStatus([])).toBeNull();
  });
});

describe("importantChecks", () => {
  // Runs in turn order; each suite's newest run is its card, as the live card loads them.
  const checks = (runs: ReadonlyArray<readonly [string, string, string?]>) => {
    const entries = runs.map(([input, output, status], order) => ({
      order,
      card: card(input, output, status),
    }));
    const suites = groupTestRunsBySuite(entries, (entry) => entry.card);
    const { visible, hidden } = importantChecks(
      suites.map((suite) => ({
        suite,
        card: suite.runs.at(-1)!.card,
        order: suite.runs.at(-1)!.order,
      })),
    );
    const describe = (row: (typeof visible)[number]) =>
      `${row.area ?? "Tests"}${row.narrowed ? ` ${testRunTarget(row.card.command)}` : ""}: ${row.card.status}`;
    return { visible: visible.map(describe), hidden: hidden.map(describe) };
  };
  const server = "cd apps/server && pnpm test";
  const web = "cd apps/web && pnpm test";

  it("shows one row per area, its newest whole-suite run, and hides narrowed re-runs", () => {
    expect(
      checks([
        [server, "20 passed | 1 failed"],
        [`${server} src/a.test.ts`, "0 passed | 1 failed"],
        [`${server} src/a.test.ts`, "1 passed"],
        [`${server} -t "loads"`, "1 passed"],
        [server, "21 passed"],
        [web, "17 passed"],
      ]),
    ).toEqual({
      visible: ["Server: done", "Web: done"],
      hidden: ["Server src/a.test.ts: done", "Server -t loads: done"],
    });
  });

  it("keeps a narrowed failure visible until a broader run of its area passes", () => {
    const failing: Array<readonly [string, string]> = [
      [server, "21 passed"],
      [`${server} src/a.test.ts`, "0 passed | 1 failed"],
    ];
    expect(checks(failing).visible).toEqual(["Server: done", "Server src/a.test.ts: failed"]);
    expect(checks([...failing, [server, "22 passed"]])).toEqual({
      visible: ["Server: done"],
      hidden: ["Server src/a.test.ts: failed"],
    });
    // A broader run that fails does not settle it.
    expect(checks([...failing, [server, "21 passed | 1 failed"]]).visible).toEqual([
      "Server: failed",
      "Server src/a.test.ts: failed",
    ]);
  });

  it("falls back to an area's newest run when it never ran whole, and shows a running re-run", () => {
    expect(
      checks([
        [`${web} src/a.test.ts`, "3 passed"],
        [`${web} src/b.test.ts`, "4 passed"],
        [`${server} src/c.test.ts`, "", "running"],
      ]),
    ).toEqual({
      visible: ["Web src/b.test.ts: done", "Server src/c.test.ts: running"],
      hidden: ["Web src/a.test.ts: done"],
    });
  });

  it("folds unnamed runs into the turn's only area, and keeps them apart when areas differ", () => {
    expect(
      checks([
        [server, "3659 passed | 5 failed"],
        ["pnpm test", "3664 passed"],
      ]),
    ).toEqual({ visible: ["Server: done"], hidden: ["Server: failed"] });
    expect(
      checks([
        [server, "21 passed"],
        [web, "17 passed"],
        ["pnpm test", "", "running"],
      ]).visible,
    ).toEqual(["Server: done", "Web: done", "Tests: running"]);
  });

  it("shows at most three rows, hiding the oldest passing areas, never a failure", () => {
    const areas = ["one", "two", "three", "four"].map(
      (name) => [`cd packages/${name} && pnpm test`, "5 passed"] as const,
    );
    expect(checks(areas)).toEqual({
      visible: ["Two: done", "Three: done", "Four: done"],
      hidden: ["One: done"],
    });
    expect(checks([[areas[0]![0], "4 passed | 1 failed"], ...areas.slice(1)]).visible).toEqual([
      "One: failed",
      "Three: done",
      "Four: done",
    ]);
  });

  it("brings the screenshot's ten runs down to two rows", () => {
    const { visible, hidden } = checks([
      [`${server} src/a.test.ts`, "21 passed"],
      [`${server} src/b.test.ts`, "0 passed | 1 failed"],
      [`${server} -t "x"`, ""],
      [`${server} src/b.test.ts`, "1 passed"],
      [server, "1353 passed | 1 failed"],
      [`${server} src/c.test.ts`, "Error: boom", "completed"],
      [server, "3659 passed | 5 failed"],
      [`${server} src/d.test.ts`, "0 passed | 1 failed"],
      [server, "3664 passed"],
      [web, "17 passed"],
    ]);
    expect(visible).toEqual(["Server: done", "Web: done"]);
    expect(hidden).toHaveLength(5);
  });
});

describe("deriveLiveActivity", () => {
  const item = (id: string, value: OrchestrationV2TurnItem) => ({ id, item: value });

  it("puts the checklist step, the newest command and the test runs together", () => {
    const activity = deriveLiveActivity([
      item(
        "todo",
        todo([
          { id: "1", text: "Find the bug", status: "completed" },
          { id: "2", text: "Run the tests", status: "running" },
          { id: "3", text: "Open a PR", status: "pending" },
        ]),
      ),
      item("t1", command(`${SETUP}; pnpm test`, "1 failed")),
      item("t2", command("pnpm test", "", "running")),
    ]);
    expect(activity?.step).toEqual({ index: 1, text: "Run the tests" });
    expect(activity?.command).toEqual({ phrase: "tests", running: true });
    expect(activity?.tests.map((entry) => entry.id)).toEqual(["t1", "t2"]);
  });

  it("has nothing to show before the agent runs a command or makes a checklist", () => {
    expect(deriveLiveActivity([])).toBeNull();
  });
});
