// @effect-diagnostics nodeBuiltinImport:off - runs Vitest discovery against the real checkout.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { shardedTestFiles } from "./sharded-tests.ts";

const root = NodePath.resolve(import.meta.dirname, "../..");
const workflow = NodeFS.readFileSync(NodePath.join(root, ".github/workflows/ci.yml"), "utf8");
const require = NodeModule.createRequire(import.meta.url);

const job = (id: string) => {
  const block = workflow.split(/^(?= {2}[\w-]+:\n)/m).find((part) => part.startsWith(`  ${id}:\n`));
  if (!block) throw new Error(`ci.yml has no ${id} job`);
  return block;
};
const matrix = (block: string, key: string) =>
  new RegExp(`^ {8}${key}: \\[(.*)\\]$`, "m").exec(block)?.[1]?.split(", ");

function testFiles(directory: string): string[] {
  return NodeFS.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(directory, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", ".repos", ".t3"].includes(entry.name) ? [] : testFiles(path);
    }
    return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

describe("CI shards", () => {
  it.each(["server", "web"])("runs every %s test file in exactly one shard", async (suite) => {
    const block = job(`test-${suite}-shard`);
    const shards = matrix(block, "shard") ?? [];
    const count = shards.length;
    expect(count).toBeGreaterThan(1);
    // The matrix, the job name and the --shard argument must agree, or a shard never runs.
    expect(shards).toEqual(Array.from({ length: count }, (_, index) => String(index + 1)));
    expect(block).toContain(`name: Test ${suite} (\${{ matrix.shard }}/${count})\n`);
    expect(block).toContain(`--shard="$SHARD/${count}"\n`);

    const directory = NodePath.join(root, "apps", suite);
    const picked: string[] = [];
    for (const shard of shards) {
      const files = await shardedTestFiles(directory, `${shard}/${count}`);
      expect(files.length).toBeGreaterThan(0);
      picked.push(...files);
    }
    expect(picked.toSorted()).toEqual(testFiles(directory).toSorted());
  });

  it("runs every package's tests in exactly one job", () => {
    const { readWorkspace } = require("../../.github/scripts/ci-changes.cjs");
    const { GROUPS, OWN_JOB, packagesIn } = require("../../.github/scripts/ci-test-groups.cjs");
    expect(matrix(job("test-packages-group"), "group")).toEqual(GROUPS);
    const packages: Array<{ name: string; hasTest: boolean }> = readWorkspace();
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

  it("keeps the required check names on jobs that need every part", () => {
    for (const suite of ["packages", "web", "server"]) {
      const block = job(`test-${suite}`);
      const parts = suite === "packages" ? "test-packages-group" : `test-${suite}-shard`;
      expect(block).toContain(`name: Test ${suite}\n`);
      expect(block).toContain(`needs: [changes, ${parts}]\n`);
      expect(block).toContain("if: always()\n");
    }
  });
});
