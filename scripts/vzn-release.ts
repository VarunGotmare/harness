// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Usage: node scripts/vzn-release.ts <version> [--upload | --publish]. No flag is a dry run.
// --upload sends this machine's build to a draft release; run it on the Mac and on Windows.
// --publish makes the draft public once both are on it. Drafts are invisible to installed apps.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const repo = process.env.VZN_RELEASE_REPO ?? "YuvrajxGarg/vzn";
const releaseDir = NodePath.resolve(process.env.VZN_RELEASE_DIR ?? "release");
const args = process.argv.slice(2);
const version = args.find((arg) => !arg.startsWith("--"))?.replace(/^v/, "");
const upload = args.includes("--upload");
const publish = args.includes("--publish");

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: node scripts/vzn-release.ts <version like 0.4.0> [--upload | --publish]");
  process.exit(1);
}
const tag = `v${version}`;

// The updater reads latest.yml (Windows) and latest-mac.yml (Mac); the installers and
// blockmaps they name must sit next to them in the same release.
const required = {
  win: ["latest.yml", `VZN-${version}-x64.exe`, `VZN-${version}-x64.exe.blockmap`],
  mac: [
    "latest-mac.yml",
    `VZN-${version}-arm64.dmg`,
    `VZN-${version}-arm64.dmg.blockmap`,
    `VZN-${version}-arm64.zip`,
    `VZN-${version}-arm64.zip.blockmap`,
  ],
};

function gh(ghArgs: string[], options: { allowFailure?: boolean } = {}) {
  const result = NodeChildProcess.spawnSync("gh", ghArgs, { encoding: "utf8" });
  if (result.status !== 0 && !options.allowFailure) {
    console.error(result.stderr || result.stdout);
    process.exit(result.status ?? 1);
  }
  return result;
}

function readRelease() {
  const result = gh(["release", "view", tag, "--repo", repo, "--json", "isDraft,assets"], {
    allowFailure: true,
  });
  if (result.status !== 0) return null;
  const parsed = JSON.parse(result.stdout) as { isDraft: boolean; assets: { name: string }[] };
  return { isDraft: parsed.isDraft, assets: new Set(parsed.assets.map((asset) => asset.name)) };
}

function localFiles() {
  if (!NodeFS.existsSync(releaseDir)) return [];
  return NodeFS.readdirSync(releaseDir).filter(
    (name) =>
      (name === "latest.yml" || name === "latest-mac.yml" || name.startsWith(`VZN-${version}-`)) &&
      /\.(yml|exe|dmg|zip|blockmap)$/.test(name),
  );
}

function feedVersion(file: string) {
  const match = /^version:\s*(\S+)/m.exec(NodeFS.readFileSync(file, "utf8"));
  return match?.[1];
}

if (publish) {
  const release = readRelease();
  if (!release) {
    console.error(`No release ${tag} on ${repo}. Run --upload on each machine first.`);
    process.exit(1);
  }
  if (!release.isDraft) {
    console.log(`${tag} is already public.`);
    process.exit(0);
  }
  const missing = [...required.win, ...required.mac].filter((name) => !release.assets.has(name));
  if (missing.length > 0) {
    console.error(`${tag} is missing:\n  ${missing.join("\n  ")}`);
    process.exit(1);
  }
  gh(["release", "edit", tag, "--repo", repo, "--draft=false", "--latest"]);
  console.log(`Published ${tag}: https://github.com/${repo}/releases/tag/${tag}`);
  process.exit(0);
}

const files = localFiles();
for (const feed of ["latest.yml", "latest-mac.yml"]) {
  if (!files.includes(feed)) continue;
  const found = feedVersion(NodePath.join(releaseDir, feed));
  if (found !== version) {
    console.error(`${feed} in ${releaseDir} is for ${found}, not ${version}. Rebuild first.`);
    process.exit(1);
  }
}
const platforms = (Object.keys(required) as Array<keyof typeof required>).filter((platform) =>
  required[platform].every((name) => files.includes(name)),
);
if (platforms.length === 0) {
  console.error(`No complete ${version} build in ${releaseDir}. Expected one of:`);
  for (const [platform, names] of Object.entries(required)) {
    console.error(`  ${platform}: ${names.join(", ")}`);
  }
  process.exit(1);
}
// Installed Macs only accept an update signed by the same certificate as themselves (Squirrel.Mac
// checks the designated requirement), and an ad-hoc app can never be updated at all.
const macSignIdentity = process.env.VZN_MAC_SIGN_IDENTITY?.trim() || "VZN Local Signing";
function verifyMacSignature(zipName: string) {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node release script, not Effect code
  if (NodeOS.platform() !== "darwin") {
    console.error(`Check ${zipName} on the Mac: only macOS can verify its signature.`);
    process.exit(1);
  }
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vzn-sig-"));
  try {
    const run = (command: string, commandArgs: string[]) =>
      NodeChildProcess.spawnSync(command, commandArgs, { encoding: "utf8" });
    const unzip = run("ditto", ["-x", "-k", NodePath.join(releaseDir, zipName), dir]);
    const app = NodePath.join(dir, "VZN.app");
    if (unzip.status !== 0 || !NodeFS.existsSync(app)) {
      console.error(`Could not unpack VZN.app from ${zipName}.\n${unzip.stderr}`);
      process.exit(1);
    }
    const identity = run(process.execPath, [
      NodePath.join(import.meta.dirname, "verify-desktop-identity.ts"),
      app,
    ]);
    if (identity.status !== 0) {
      console.error(`${zipName} would brick installed Macs: ${identity.stderr.trim()}`);
      process.exit(1);
    }
    const details = run("codesign", ["-dvv", app]).stderr;
    const verify = run("codesign", ["--verify", "--deep", "--strict", app]);
    const problems = [
      /Signature=adhoc/.test(details) ? "it is ad-hoc signed" : null,
      details.includes(`Authority=${macSignIdentity}`)
        ? null
        : `it is not signed by "${macSignIdentity}"`,
      verify.status === 0 ? null : `codesign --verify failed: ${verify.stderr.trim()}`,
    ].filter((problem) => problem !== null);
    if (problems.length > 0) {
      console.error(
        `${zipName} would break Mac auto-updates: ${problems.join("; ")}.\n` +
          "Rebuild with `pnpm run dist:vzn:mac` (signs with the VZN certificate), then try again.",
      );
      process.exit(1);
    }
    console.log(`${zipName} is signed by "${macSignIdentity}".`);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}
if (platforms.includes("mac")) verifyMacSignature(`VZN-${version}-arm64.zip`);

const toUpload = platforms.flatMap((platform) => required[platform]);

console.log(`${tag} → ${repo} (${platforms.join(" + ")} from ${releaseDir})`);
for (const name of toUpload) console.log(`  ${name}`);

if (!upload) {
  console.log("\nDry run. Add --upload to send these to a draft release.");
  process.exit(0);
}

const existing = readRelease();
const paths = toUpload.map((name) => NodePath.join(releaseDir, name));
if (!existing) {
  const commit = NodeChildProcess.spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  gh([
    "release",
    "create",
    tag,
    ...paths,
    "--repo",
    repo,
    "--draft",
    "--title",
    `VZN ${version}`,
    "--notes",
    `VZN ${version}, built from ${commit}.`,
  ]);
} else {
  if (!existing.isDraft) {
    console.error(`${tag} is already public; not replacing its files. Bump the version instead.`);
    process.exit(1);
  }
  // No --clobber: the draft could be published between the check above and the upload, and a
  // clobbering upload would then swap a live release's files. A file already on the draft must
  // be removed from it by hand (gh release delete-asset) before uploading again.
  const present = toUpload.filter((name) => existing.assets.has(name));
  if (present.length > 0) {
    console.error(
      `Draft ${tag} already has ${present.join(", ")}. Delete them from the draft first, then upload again.`,
    );
    process.exit(1);
  }
  gh(["release", "upload", tag, ...paths, "--repo", repo]);
}

const after = readRelease();
if (!after?.isDraft) {
  console.error(
    `::error:: ${tag} was published while uploading. Check its files on ${repo} by hand now.`,
  );
  process.exit(1);
}
const waiting = Object.entries(required)
  .filter(([, names]) => !names.every((name) => after?.assets.has(name)))
  .map(([platform]) => platform);
console.log(
  waiting.length > 0
    ? `Uploaded to draft ${tag}. Still waiting on: ${waiting.join(", ")}.`
    : `Draft ${tag} has Mac and Windows. Run with --publish to release it.`,
);
