// @effect-diagnostics nodeBuiltinImport:off - runs Vitest discovery against the real checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { describe, expect, it } from "vite-plus/test";

import { shardedTestFiles } from "./sharded-tests.ts";

const root = NodePath.resolve(import.meta.dirname, "../..");
const workflow = NodeFS.readFileSync(NodePath.join(root, ".github/workflows/ci.yml"), "utf8");
const require = NodeModule.createRequire(import.meta.url);

const {
  readWorkspace,
}: {
  readWorkspace: () => Array<{ name: string; dir: string; hasTest: boolean }>;
} = require("../../.github/scripts/ci-changes.cjs");
const vp = NodePath.join(root, "node_modules/vite-plus/bin/vp");

const job = (id: string) => {
  const block = workflow.split(/^(?= {2}[\w-]+:\n)/m).find((part) => part.startsWith(`  ${id}:\n`));
  if (!block) throw new Error(`ci.yml has no ${id} job`);
  return block;
};
const matrix = (block: string, key: string) =>
  new RegExp(`^ {8}${key}: \\[(.*)\\]$`, "m").exec(block)?.[1]?.split(", ");

// Test files in no CI job today. Delete an entry when its file gets a job; don't add one to hide a
// new test.
const UNTESTED_IN_CI = [
  ".github/scripts/check-nightly-release.test.cjs",
  ".github/scripts/mobile-ios-preview-record.test.cjs",
  ".github/scripts/mobile-preview-comment.test.cjs",
  ".github/scripts/relay-state-output.test.cjs",
  ".github/scripts/test-delta.test.cjs",
  ".github/scripts/thread-transfer-report.test.cjs",
  ".github/scripts/vercel-deployment-output.test.cjs",
  ".github/scripts/workflow-credentials.test.cjs",
];

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

// Every test file in the checkout, new ones included, but not ignored build output.
async function testFiles(directory = ""): Promise<string[]> {
  const { stdout } = await execFile(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", directory || "."],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  );
  return [...new Set(stdout.split("\0"))]
    .filter((file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file))
    .filter((file) => NodeFS.existsSync(NodePath.join(root, file)))
    .toSorted();
}

// The test files a package's own test command finds. Only plain `vp test run` commands with these
// options are understood, so a filter that skips tests inside a file fails here.
async function discoveredFiles(directory: string, command: string): Promise<string[]> {
  const options = /^vp test run((?: --passWithNoTests| --(?:config|dir|project) [\w./-]+)*)$/.exec(
    command,
  )?.[1];
  if (options === undefined) throw new Error(`${directory} has an unexpected test: ${command}`);
  const args = options.split(" ").filter((arg) => arg && arg !== "--passWithNoTests");
  const { stdout } = await execFile(
    process.execPath,
    [vp, "test", "list", "--filesOnly", "--json", ...args],
    { cwd: NodePath.join(root, directory), maxBuffer: 64 * 1024 * 1024 },
  );
  const found: Array<{ file: string }> = JSON.parse(stdout.slice(stdout.search(/^\[/m)));
  return found.map(({ file }) => NodePath.relative(root, file).replaceAll("\\", "/"));
}

const gate = (name: string, parts: string, needed: string) => `test-${name}:
    name: Test ${name}
    needs: [changes, ${parts}]
    if: always()
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Require every part to pass
        env:
          CHANGES: \${{ needs.changes.result }}
          NEEDED: \${{ needs.changes.outputs.${needed} }}
          TESTS: \${{ needs.${parts}.result }}
        run: |
          echo "changes=$CHANGES needed=$NEEDED tests=$TESTS"
          [[ "$CHANGES" == success ]] || exit 1
          [[ "$TESTS" == success ]] || [[ "$NEEDED" == false && "$TESTS" == skipped ]]`;

describe("CI shards", () => {
  it("runs every server test file in exactly one shard", async () => {
    const block = job("test-server-shard");
    const shards = matrix(block, "shard") ?? [];
    const count = shards.length;
    expect(count).toBeGreaterThan(1);
    // The matrix, the job name and the --shard argument must agree, or a shard never runs.
    expect(shards).toEqual(Array.from({ length: count }, (_, index) => String(index + 1)));
    expect(block).toContain(`name: Test server (\${{ matrix.shard }}/${count})\n`);
    expect(block).toContain(`run: vp test run --shard="$SHARD/${count}"\n`);

    const picked: string[] = [];
    for (const shard of shards) {
      const files = await shardedTestFiles(NodePath.join(root, "apps/server"), `${shard}/${count}`);
      expect(files.length).toBeGreaterThan(0);
      picked.push(...files.map((file) => NodePath.relative(root, file).replaceAll("\\", "/")));
    }
    expect(picked.toSorted()).toEqual(await testFiles("apps/server"));
  });

  it("finds every test file with exactly one package's test command", async () => {
    const commands = readWorkspace().flatMap(({ name, dir }) => {
      const manifest = JSON.parse(
        NodeFS.readFileSync(NodePath.join(root, dir, "package.json"), "utf8"),
      );
      const command: string | undefined = manifest.scripts?.test;
      return command && name !== "@t3tools/monorepo" ? [{ dir, command }] : [];
    });
    const found: string[] = [];
    const next = commands.values();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const { dir, command } of next) found.push(...(await discoveredFiles(dir, command)));
      }),
    );
    expect([...found, ...UNTESTED_IN_CI].toSorted()).toEqual(await testFiles());
  });

  it("runs every package's tests in exactly one job", () => {
    const { GROUPS, OWN_JOB, packagesIn } = require("../../.github/scripts/ci-test-groups.cjs");
    expect(matrix(job("test-packages-group"), "group")).toEqual(GROUPS);
    const packages = readWorkspace();
    const tested = packages.filter((pkg) => pkg.hasTest).map((pkg) => pkg.name);
    const grouped = GROUPS.flatMap((group: string) => packagesIn(group, [], packages));
    expect([...grouped, ...tested.filter((name) => OWN_JOB.has(name))].toSorted()).toEqual(
      tested.toSorted(),
    );
    const selected = ["@t3tools/mobile", "@t3tools/shared"];
    expect(GROUPS.flatMap((group: string) => packagesIn(group, selected, packages))).toEqual(
      selected,
    );
  });

  it("passes a split suite only when every part passed", () => {
    expect(job("test-packages").trim()).toBe(gate("packages", "test-packages-group", "test"));
    expect(job("test-server").trim()).toBe(gate("server", "test-server-shard", "test_server"));
    expect(workflow).not.toMatch(/continue-on-error|\|\| *true/);
  });

  it("runs the tests in each job", () => {
    expect(job("test-packages-group")).toContain(
      'vp run --concurrency-limit 2 "${filters[@]}" test\n',
    );
    expect(job("test-web")).toContain("name: Test web\n");
    expect(job("test-web")).toContain("run: vp run --filter @t3tools/web test\n");
  });

  it("keeps two pull requests under GitHub's 20 jobs at once", () => {
    const parts = (id: string, key: string) => matrix(job(id), key)?.length ?? 0;
    // Plus the checks and web jobs.
    const jobs = parts("test-server-shard", "shard") + parts("test-packages-group", "group") + 2;
    expect(jobs).toBeLessThanOrEqual(10);
  });
});
