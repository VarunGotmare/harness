// @effect-diagnostics nodeBuiltinImport:off - runs the CI script with stand-in apt commands.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const script = NodePath.resolve(
  import.meta.dirname,
  "../../.github/actions/install-apt-packages/verify.sh",
);
const sha = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const entry = (name: string, version: string, content: string, variant?: string) =>
  [
    `Package: ${name}`,
    "Architecture: amd64",
    ...(variant ? [`Architecture-Variant: ${variant}`] : []),
    `Version: ${version}`,
    `SHA256: ${sha(content)}`,
    "",
    "",
  ].join("\n");

let home: string;
let debs: string;
beforeEach(() => {
  home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "verify-apt-"));
  debs = NodePath.join(home, "debs");
  NodeFS.mkdirSync(debs);
});
afterEach(() => NodeFS.rmSync(home, { recursive: true, force: true }));

function verify(index: string, mode: string[] = [], installed = "") {
  const command = (name: string, body: string) =>
    NodeFS.writeFileSync(NodePath.join(home, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  NodeFS.writeFileSync(NodePath.join(home, "index"), index);
  command("apt-cache", `cat "${home}/index"`);
  command("sudo", '"$@"');
  command("dpkg-query", `echo "${installed}"`);
  NodeChildProcess.execFileSync("bash", [script, debs, ...mode], {
    env: { ...process.env, PATH: `${home}:${process.env.PATH}` },
  });
  return NodeFS.readdirSync(debs).toSorted();
}
const deb = (name: string, content: string) =>
  NodeFS.writeFileSync(NodePath.join(debs, name), content);

describe("install-apt-packages/verify.sh", () => {
  it("keeps packages named for their architecture or its variant", () => {
    deb("plain_1.0_amd64.deb", "plain");
    deb("variant_2%3a1.0_amd64v3.deb", "variant");
    const index = entry("plain", "1.0", "plain") + entry("variant", "2:1.0", "variant", "amd64v3");
    expect(verify(index)).toEqual(["plain_1.0_amd64.deb", "variant_2%3a1.0_amd64v3.deb"]);
  });

  it("deletes altered, renamed, unknown and linked packages", () => {
    const index = entry("variant", "1.0", "good", "amd64v3") + entry("plain", "1.0", "plain");
    deb("variant_1.0_amd64v3.deb", "evil");
    deb("variant_1.0_amd64.deb", "good");
    deb("plain_1.0_amd64v3.deb", "plain");
    deb("other_1.0_amd64.deb", "plain");
    NodeFS.symlinkSync("/etc/hosts", NodePath.join(debs, "plain_1.0_amd64.deb"));
    expect(verify(index)).toEqual([]);
  });

  it("deletes everything when the index is empty", () => {
    deb("plain_1.0_amd64.deb", "plain");
    expect(verify("")).toEqual([]);
  });

  it("keeps only installed packages when asked", () => {
    const index = entry("one", "2:1.0", "one", "amd64v3") + entry("two", "3.0", "two");
    deb("one_2%3a1.0_amd64v3.deb", "one");
    deb("two_3.0_amd64.deb", "two");
    expect(verify(index, ["installed"], "installed 2:1.0")).toEqual(["one_2%3a1.0_amd64v3.deb"]);
  });
});
