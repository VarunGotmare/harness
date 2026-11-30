// @effect-diagnostics nodeBuiltinImport:off - Runs the workflow's real shell step against a fake gh.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const workflowPath = NodePath.resolve(
  import.meta.dirname,
  "../.github/workflows/release-desktop.yml",
);

/** The `run: |` body of the step with this name, dedented. */
function stepScript(workflow: string, stepName: string): string {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`step "${stepName}" not found`);
  const runLine = lines.findIndex((line, index) => index > start && line.trim() === "run: |");
  const body: string[] = [];
  const indent = /^\s*/.exec(lines[runLine + 1] ?? "")?.[0].length ?? 0;
  for (const line of lines.slice(runLine + 1)) {
    if (line.trim() !== "" && (/^\s*/.exec(line)?.[0].length ?? 0) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

// Logs every call and answers `release view` like gh does for a missing, draft or public release.
const fakeGh = `#!/bin/bash
echo "$*" >> "$GH_LOG"
if [[ "$1 $2" == "release view" ]]; then
  case "$FAKE_RELEASE" in
    missing) echo "release not found" >&2; exit 1 ;;
    draft) echo true ;;
    published) echo false ;;
  esac
fi
`;

const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-release-workflow-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

function runPublish(release: "missing" | "draft" | "published") {
  const dir = NodeFS.mkdtempSync(NodePath.join(root, `${release}-`));
  NodeFS.mkdirSync(NodePath.join(dir, "bin"));
  NodeFS.writeFileSync(NodePath.join(dir, "bin/gh"), fakeGh, { mode: 0o755 });
  NodeFS.mkdirSync(NodePath.join(dir, "release-publish"));
  NodeFS.writeFileSync(NodePath.join(dir, "release-publish/VZN-1.2.3-arm64.dmg"), "");
  const log = NodePath.join(dir, "gh.log");
  const script = stepScript(NodeFS.readFileSync(workflowPath, "utf8"), "Publish GitHub release");
  const result = NodeChildProcess.spawnSync("bash", ["-c", script], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: `${NodePath.join(dir, "bin")}:${process.env.PATH ?? ""}`,
      GH_LOG: log,
      FAKE_RELEASE: release,
      RELEASE_REPO: "owner/vzn",
      VERSION: "1.2.3",
      SOURCE_SHA: "abcdef0123456789",
    },
  });
  const calls = NodeFS.existsSync(log) ? NodeFS.readFileSync(log, "utf8").trim().split("\n") : [];
  return { status: result.status, stdout: result.stdout, calls };
}

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "release-desktop workflow publish step",
  () => {
    it("refuses to replace the files of a published release", () => {
      const result = runPublish("published");
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("v1.2.3 in owner/vzn is already published");
      expect(result.calls.some((call) => call.startsWith("release upload"))).toBe(false);
      expect(result.calls.some((call) => call.startsWith("release create"))).toBe(false);
    });

    it("refills an existing draft", () => {
      const result = runPublish("draft");
      expect(result.status).toBe(0);
      expect(result.calls).toContainEqual(
        "release upload v1.2.3 release-publish/VZN-1.2.3-arm64.dmg --repo owner/vzn --clobber",
      );
    });

    it("creates the release when the tag has none", () => {
      const result = runPublish("missing");
      expect(result.status).toBe(0);
      expect(result.calls.some((call) => call.startsWith("release create v1.2.3"))).toBe(true);
      expect(result.calls.some((call) => call.startsWith("release upload"))).toBe(false);
    });
  },
);
