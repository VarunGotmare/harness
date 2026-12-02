import type { HookCallback, HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";

/** Git commands whose `--no-verify` skips the repository's own hooks. */
const VERIFYING_COMMANDS: ReadonlySet<string> = new Set([
  "commit",
  "push",
  "merge",
  "rebase",
  "am",
  "pull",
]);
// Short options of `git commit` that take a value, so later letters in the cluster are that value.
const COMMIT_VALUE_OPTIONS = "mFCctS";
// Global options before the subcommand that take a separate value.
const GLOBAL_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-c", "-C", "--git-dir", "--work-tree"]);

/** Splits a shell command into simple commands of words, honoring quotes. Good enough to spot flags. */
function simpleCommands(command: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: "'" | '"' | null = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let index = 0; index < command.length; index++) {
    const character = command[index]!;
    if (quote !== null) {
      if (character === quote) quote = null;
      else if (character === "\\" && quote === '"' && index + 1 < command.length)
        word += command[++index];
      else word += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      inWord = true;
    } else if (character === "\\" && index + 1 < command.length) {
      word += command[++index];
      inWord = true;
    } else if (/[;&|\n()`]/.test(character)) {
      endCommand();
    } else if (/\s/.test(character)) {
      endWord();
    } else {
      word += character;
      inWord = true;
    }
  }
  endCommand();
  return commands;
}

/** True when a shell command runs git in a way that skips the repository's commit or push hooks. */
export function skipsGitHooks(command: string): boolean {
  return simpleCommands(command).some((words) => {
    const gitAt = words.findIndex((word) => word === "git" || word.endsWith("/git"));
    if (gitAt < 0) return false;
    let index = gitAt + 1;
    while (index < words.length && words[index]!.startsWith("-")) {
      index += GLOBAL_VALUE_OPTIONS.has(words[index]!) ? 2 : 1;
    }
    const subcommand = words[index];
    if (subcommand === undefined || !VERIFYING_COMMANDS.has(subcommand)) return false;
    const args = words.slice(index + 1);
    const endOfOptions = args.indexOf("--");
    const options = endOfOptions < 0 ? args : args.slice(0, endOfOptions);
    return options.some((arg) => {
      if (arg === "--no-verify") return true;
      if (subcommand !== "commit" || !/^-[^-]/.test(arg)) return false;
      for (const letter of arg.slice(1)) {
        if (letter === "n") return true;
        if (COMMIT_VALUE_OPTIONS.includes(letter)) return false;
      }
      return false;
    });
  });
}

const DENIAL =
  "Blocked by VZN: this git command skips the repository's hooks (--no-verify). Hooks are the project's own checks, so run the command without skipping them and fix what they report. If a hook itself is broken or missing a dependency, say so to the user; only they can choose to skip it, by running the command themselves.";

/** PreToolUse hooks that deny shell commands which skip git's commit and push hooks. */
export function gitHooksGuardHooks(): HookCallbackMatcher[] {
  const guard: HookCallback = (hookInput) => {
    const command =
      hookInput.hook_event_name === "PreToolUse" &&
      typeof hookInput.tool_input === "object" &&
      hookInput.tool_input !== null
        ? (hookInput.tool_input as { readonly command?: unknown }).command
        : undefined;
    return Promise.resolve(
      typeof command === "string" && skipsGitHooks(command)
        ? {
            hookSpecificOutput: {
              hookEventName: "PreToolUse" as const,
              permissionDecision: "deny" as const,
              permissionDecisionReason: DENIAL,
            },
          }
        : {},
    );
  };
  return [{ matcher: "^Bash$", hooks: [guard] }];
}
