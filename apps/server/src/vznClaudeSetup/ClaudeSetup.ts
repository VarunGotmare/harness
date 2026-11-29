// @effect-diagnostics nodeBuiltinImport:off - Runs Claude's installer and `claude auth login` as long-lived child processes.
import {
  VznClaudeSetupError,
  type VznClaudeSetupAction,
  type VznClaudeSetupPhase,
  type VznClaudeSetupStatus,
} from "@t3tools/contracts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

import type { ClaudeCli } from "../vznPlugins/ClaudePluginManager.ts";

/**
 * First-run setup of Claude Code, so a new user never needs a terminal: install Git (Windows
 * only), run Claude's official native installer, then hand sign-in to `claude auth login`.
 * Claude Code opens the browser and stores its own credentials; VZN only reads `auth status`.
 */

const LOG_LINES = 60;
// The host's platform, set from the resolved Claude CLI before any work runs.
let hostPlatform: NodeJS.Platform = "darwin";
const isWindowsHost = () => hostPlatform === "win32";

// pipefail, so a failed download is not hidden behind bash exiting 0 on empty input.
const POSIX_INSTALL = "set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash";
const WINDOWS_INSTALL = "irm https://claude.ai/install.ps1 | iex";
const WINGET_GIT = [
  "install",
  "--id",
  "Git.Git",
  "-e",
  "--source",
  "winget",
  "--silent",
  "--accept-package-agreements",
  "--accept-source-agreements",
  "--disable-interactivity",
];

interface SetupState {
  phase: VznClaudeSetupPhase;
  installed: boolean;
  version: string | undefined;
  signedIn: boolean;
  email: string | undefined;
  needsGit: boolean;
  signInUrl: string | undefined;
  error: string | undefined;
  log: string[];
  checkedOnce: boolean;
}

const state: SetupState = {
  phase: "idle",
  installed: false,
  version: undefined,
  signedIn: false,
  email: undefined,
  needsGit: false,
  signInUrl: undefined,
  error: undefined,
  log: [],
  checkedOnce: false,
};

let job: Promise<void> | null = null;
let child: NodeChildProcess.ChildProcess | null = null;
let cancelled = false;

const snapshot = (): VznClaudeSetupStatus => ({
  phase: state.phase,
  platform: hostPlatform,
  installed: state.installed,
  ...(state.version ? { version: state.version } : {}),
  signedIn: state.signedIn,
  ...(state.email ? { email: state.email } : {}),
  needsGit: state.needsGit,
  ...(state.signInUrl ? { signInUrl: state.signInUrl } : {}),
  ...(state.error ? { error: state.error } : {}),
  log: [...state.log],
});

// CSI codes, and OSC sequences (such as terminal hyperlinks) ended by BEL or ST.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

function appendLog(chunk: string) {
  for (const raw of chunk.split(/\r?\n|\r/)) {
    const line = raw.replace(ANSI, "").trimEnd();
    if (line.trim() === "") continue;
    state.log.push(line);
  }
  if (state.log.length > LOG_LINES) state.log.splice(0, state.log.length - LOG_LINES);
}

/** Where Claude's native installer puts the `claude` launcher. */
function nativeClaudeBinDir() {
  return NodePath.join(NodeOS.homedir(), ".local", "bin");
}

function nativeClaudePath() {
  return NodePath.join(nativeClaudeBinDir(), isWindowsHost() ? "claude.exe" : "claude");
}

const gitCmdDirs = () =>
  isWindowsHost()
    ? [
        NodePath.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "cmd"),
        NodePath.join(process.env.LOCALAPPDATA ?? "", "Programs", "Git", "cmd"),
      ]
    : [];

function pathKey(env: NodeJS.ProcessEnv) {
  return Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
}

function addToPath(env: NodeJS.ProcessEnv, dir: string) {
  const key = pathKey(env);
  const entries = (env[key] ?? "").split(NodePath.delimiter).filter(Boolean);
  const normalize = (entry: string) =>
    NodePath.resolve(entry)
      .toLowerCase()
      .replace(/[\\/]+$/, "");
  if (entries.some((entry) => normalize(entry) === normalize(dir))) return;
  env[key] = [dir, ...entries].join(NodePath.delimiter);
}

/**
 * A desktop app starts with the login PATH, which often lacks `~/.local/bin` right after the
 * installer ran (it only prints a note about it). Adding it lets every Claude session find the
 * native install without a restart or a custom binary path.
 */
export function ensureNativeClaudeOnPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  hostPlatform = platform;
  if (NodeFS.existsSync(nativeClaudePath())) addToPath(env, nativeClaudeBinDir());
  for (const dir of gitCmdDirs()) {
    if (NodeFS.existsSync(NodePath.join(dir, "git.exe"))) addToPath(env, dir);
  }
}

function withPath(cli: ClaudeCli): ClaudeCli {
  ensureNativeClaudeOnPath(process.env, cli.platform);
  const env = { ...cli.env };
  ensureNativeClaudeOnPath(env, cli.platform);
  const command =
    cli.command === "claude" && NodeFS.existsSync(nativeClaudePath())
      ? nativeClaudePath()
      : cli.command;
  return { ...cli, env, command };
}

interface Output {
  readonly code: number | null;
  readonly stdout: string;
  readonly missing: boolean;
}

function spawnTracked(
  command: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  options: { readonly shell?: boolean; readonly log?: boolean; readonly timeoutMs?: number } = {},
  onOutput?: (text: string) => void,
): Promise<Output> {
  return new Promise((resolve) => {
    let stdout = "";
    let proc: NodeChildProcess.ChildProcess;
    try {
      proc = NodeChildProcess.spawn(command, [...args], {
        env,
        cwd: NodeOS.homedir(),
        windowsHide: true,
        shell: options.shell ?? false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      resolve({ code: null, stdout: "", missing: true });
      return;
    }
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : // @effect-diagnostics-next-line globalTimers:off - a plain kill deadline on a child process outside Effect.
          setTimeout(() => proc.kill(), options.timeoutMs);
    if (options.log) child = proc;
    const take = (data: Buffer) => {
      const text = data.toString("utf8");
      stdout += text;
      if (options.log) appendLog(text);
      onOutput?.(text);
    };
    proc.stdout?.on("data", take);
    proc.stderr?.on("data", take);
    let missing = false;
    proc.on("error", (error: NodeJS.ErrnoException) => {
      missing = error.code === "ENOENT";
    });
    proc.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (child === proc) child = null;
      resolve({ code, stdout, missing });
    });
  });
}

const runsThroughShell = (command: string) => isWindowsHost() && !/\.exe$/i.test(command);

async function hasGitForWindows(env: NodeJS.ProcessEnv) {
  if (!isWindowsHost()) return true;
  if (env.CLAUDE_CODE_GIT_BASH_PATH && NodeFS.existsSync(env.CLAUDE_CODE_GIT_BASH_PATH)) {
    return true;
  }
  const bash = [
    NodePath.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
    NodePath.join(process.env.LOCALAPPDATA ?? "", "Programs", "Git", "bin", "bash.exe"),
  ];
  if (bash.some((path) => NodeFS.existsSync(path))) return true;
  const where = await spawnTracked("where.exe", ["git"], env, { timeoutMs: 10_000 });
  return where.code === 0;
}

async function check(cli: ClaudeCli) {
  const resolved = withPath(cli);
  const shell = runsThroughShell(resolved.command);
  const version = await spawnTracked(resolved.command, ["--version"], resolved.env, {
    shell,
    timeoutMs: 20_000,
  });
  const installed = version.code === 0;
  const needsGit = !(await hasGitForWindows(resolved.env));
  let signedIn = false;
  let email: string | undefined;
  if (installed) {
    const status = await spawnTracked(resolved.command, ["auth", "status"], resolved.env, {
      shell,
      timeoutMs: 20_000,
    });
    try {
      const parsed: unknown = JSON.parse(status.stdout.slice(status.stdout.indexOf("{")));
      if (parsed !== null && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        signedIn = record.loggedIn === true;
        if (typeof record.email === "string") email = record.email;
      }
    } catch {
      signedIn = false;
    }
  }
  // Assigned together, so a status read during a check never sees half of it.
  state.installed = installed;
  state.version = installed ? version.stdout.trim().split(/\s+/)[0] : undefined;
  state.needsGit = needsGit;
  state.signedIn = signedIn;
  state.email = email;
  state.checkedOnce = true;
  return resolved;
}

async function installGit(cli: ClaudeCli) {
  state.phase = "installingGit";
  appendLog("Installing Git for Windows…");
  let result = await spawnTracked("winget", [...WINGET_GIT, "--scope", "user"], cli.env, {
    log: true,
  });
  if (cancelled) return;
  if (result.code !== 0 && !result.missing) {
    // Some Git packages have no per-user installer; the machine-wide one asks Windows for permission.
    result = await spawnTracked("winget", WINGET_GIT, cli.env, { log: true });
  }
  ensureNativeClaudeOnPath(process.env, cli.platform);
  if (!(await hasGitForWindows(cli.env))) {
    throw new Error(
      result.missing
        ? "VZN couldn't install Git automatically on this PC. Install Git for Windows from git-scm.com, then press Try again."
        : "Git for Windows didn't finish installing. Press Try again, or install it from git-scm.com.",
    );
  }
}

async function installClaude(cli: ClaudeCli) {
  state.phase = "installingClaude";
  appendLog("Installing Claude Code…");
  const result = isWindowsHost()
    ? await spawnTracked(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          WINDOWS_INSTALL,
        ],
        cli.env,
        { log: true },
      )
    : await spawnTracked("/bin/bash", ["-c", POSIX_INSTALL], cli.env, { log: true });
  if (cancelled) return;
  if (result.code !== 0) {
    throw new Error(
      result.missing
        ? "VZN couldn't start Claude's installer on this computer."
        : "Claude Code didn't finish installing. Check your internet connection and press Try again.",
    );
  }
}

// Ends at whitespace, so a URL cut off at the end of a chunk is not taken half-printed.
const URL_PATTERN = /https:\/\/[^\s"'<>]+(?=\s)/;

async function signIn(cli: ClaudeCli) {
  const resolved = withPath(cli);
  state.phase = "signingIn";
  state.signInUrl = undefined;
  let printed = "";
  appendLog("Opening Claude sign-in in your browser…");
  const result = await spawnTracked(
    resolved.command,
    ["auth", "login", "--claudeai"],
    resolved.env,
    { shell: runsThroughShell(resolved.command), log: true },
    (text) => {
      // Output can split a URL across chunks, so look at everything printed so far.
      printed += text;
      if (state.signInUrl !== undefined) return;
      const url = printed.replace(ANSI, "").match(URL_PATTERN)?.[0];
      if (url && /\/oauth\/authorize\?/.test(url)) state.signInUrl = url;
    },
  );
  state.signInUrl = undefined;
  if (cancelled) return;
  await check(cli);
  if (!state.signedIn) {
    throw new Error(
      result.code === 0
        ? "Sign-in finished, but Claude Code still isn't signed in. Press Try again."
        : "Sign-in didn't finish. Press Try again.",
    );
  }
}

function runJob(work: () => Promise<void>) {
  if (job !== null) return;
  cancelled = false;
  state.error = undefined;
  job = work()
    .then(() => {
      if (cancelled) return;
      state.phase = state.installed && state.signedIn ? "done" : "idle";
    })
    .catch((error: unknown) => {
      if (cancelled) return;
      state.phase = "failed";
      state.error = error instanceof Error ? error.message : String(error);
    })
    .finally(() => {
      job = null;
      if (cancelled) state.phase = "idle";
    });
}

async function setUp(cli: ClaudeCli) {
  state.phase = "checking";
  state.log = [];
  await check(cli);
  if (state.needsGit) await installGit(cli);
  if (cancelled) return;
  if (!state.installed) {
    await installClaude(cli);
    if (cancelled) return;
    await check(cli);
    if (!state.installed) {
      throw new Error(
        "Claude Code installed, but VZN can't run it yet. Restart VZN, then press Try again.",
      );
    }
  }
  if (!state.signedIn) await signIn(cli);
}

let quietChecking: Promise<void> | null = null;

/**
 * Re-reads the host without entering a busy phase, and answers once it knows, so a card that
 * re-checks while idle never flickers to "checking" and back.
 */
function quietCheck(cli: ClaudeCli) {
  quietChecking ??= check(cli)
    .then(() => {
      if (job !== null || state.phase === "failed") return;
      state.phase = state.installed && state.signedIn ? "done" : "idle";
    })
    .catch(() => undefined)
    .finally(() => {
      quietChecking = null;
    });
  return quietChecking;
}

export const runClaudeSetup = Effect.fn("ClaudeSetup.run")(function* (
  cli: ClaudeCli,
  action: VznClaudeSetupAction,
) {
  hostPlatform = cli.platform;
  switch (action.type) {
    case "status":
      if (!state.checkedOnce && job === null) yield* Effect.promise(() => quietCheck(cli));
      break;
    case "check":
      if (job === null) yield* Effect.promise(() => quietCheck(cli));
      break;
    case "setUp":
      runJob(() => setUp(cli));
      break;
    case "signIn":
      runJob(async () => {
        state.log = [];
        await signIn(cli);
      });
      break;
    case "cancel":
      cancelled = true;
      child?.kill();
      state.phase = "idle";
      state.signInUrl = undefined;
      break;
    case "submitCode": {
      const code = action.code.trim();
      if (state.phase !== "signingIn" || child === null || child.stdin === null) {
        return yield* new VznClaudeSetupError({ message: "Sign-in isn't waiting for a code." });
      }
      if (!/^[\w#.~-]{4,2048}$/.test(code)) {
        return yield* new VznClaudeSetupError({
          message: "That doesn't look like a sign-in code.",
        });
      }
      // Forwarded straight to Claude Code; VZN keeps no copy.
      child.stdin.write(`${code}\n`);
      break;
    }
  }
  return snapshot();
});
