// @effect-diagnostics nodeBuiltinImport:off - Runs the real script against a fake gh.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const script = NodePath.resolve(import.meta.dirname, "vzn-release.ts");
const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-release-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

// Knows one CI run on commit abc123. Like GitHub, it hides the run only when a filter in the query
// says something else.
const fakeGh = `#!/bin/bash
query="&\${2#*\\?}&"
for filter in "event=$RUN_EVENT" "branch=$RUN_BRANCH" "head_sha=abc123"; do
  key="&\${filter%%=*}="
  [[ "$query" == *"$key"* && "$query" != *"&$filter&"* ]] && { echo null; exit 0; }
done
echo "{\\"status\\":\\"completed\\",\\"conclusion\\":\\"$RUN_CONCLUSION\\",\\"url\\":\\"u\\"}"
`;

function ciCheck(run: { event: string; branch: string; conclusion: string }) {
  const bin = NodeFS.mkdtempSync(NodePath.join(root, "bin-"));
  NodeFS.writeFileSync(NodePath.join(bin, "gh"), fakeGh, { mode: 0o755 });
  NodeFS.writeFileSync(
    NodePath.join(bin, "git"),
    '#!/bin/bash\n[[ "$1" == rev-parse ]] && echo abc123\nexit 0\n',
    { mode: 0o755 },
  );
  return NodeChildProcess.spawnSync(process.execPath, [script, "0.0.0", "--ci-check"], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      RUN_EVENT: run.event,
      RUN_BRANCH: run.branch,
      RUN_CONCLUSION: run.conclusion,
    },
  });
}

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("vzn-release --ci-check", () => {
  it("accepts a commit whose CI passed on main", () => {
    expect(ciCheck({ event: "push", branch: "main", conclusion: "success" }).status).toBe(0);
  });

  it.each([
    { event: "push", branch: "dev", conclusion: "success" },
    { event: "pull_request", branch: "dev", conclusion: "success" },
    { event: "workflow_dispatch", branch: "main", conclusion: "success" },
  ])("refuses a commit whose only pass is $event on $branch", (run) => {
    const result = ciCheck(run);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Releases come only from main");
  });

  // Any failed job, such as Test server, fails the whole run.
  it("refuses a commit whose run on main failed", () => {
    expect(ciCheck({ event: "push", branch: "main", conclusion: "failure" }).status).toBe(1);
  });
});
