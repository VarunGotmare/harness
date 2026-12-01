// @effect-diagnostics globalConsole:off - standalone report command output.
// @effect-diagnostics globalFetch:off - optional exact counts from the Anthropic API.
// What VZN appends to each kind of Claude thread's system prompt, piece by piece; Claude Code's own
// prompt comes on top. AgentContextBudget.test.ts pins the totals. `--exact` counts with the API
// (needs ANTHROPIC_API_KEY); otherwise tokens are estimated.
import { ProviderInstanceId, ThreadId, type ClaudeAgentFile } from "@t3tools/contracts";

import {
  SPACE_MAIN_CHAT_INSTRUCTIONS,
  threadInstructions,
} from "../src/claudeAgents/ClaudeAgentFiles.ts";
import { makeClaudeQueryOptions } from "../src/orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { spaceUpdateWakeText } from "../src/orchestration-v2/spaceUpdates.ts";

/** Prose and JSON average about 3.5 characters a token; --exact asks the API instead. */
const estimateTokens = (text: string) => Math.ceil(text.length / 3.5);

/** A seven-agent crew like VZN's starter crew; the text is sample data, not the shipped copy. */
const CREW: ReadonlyArray<ClaudeAgentFile> = [
  [
    "homelander",
    "Lead agent. Plans a task and hands each part to the crew member best suited for it.",
  ],
  [
    "batman",
    "Researches the web, docs and the codebase. Use for finding sources and facts before work starts.",
  ],
  ["sherlock", "Reads documents and data and turns them into clear recommendations."],
  ["tony", "Designs UI, layouts and images that match the project's existing style."],
  ["saul", "Writes copy, docs and release notes in plain language."],
  ["walter", "Writes, tests and fixes code. Use for any change to the codebase."],
  ["kratos", "Reviews changes for security issues. Use before shipping anything sensitive."],
].map(([name, description], index) => ({
  name: name!,
  description: description!,
  prompt: `You are ${name}. ${description} Keep changes small, ask before anything irreversible, and finish with a short summary.`,
  filePath: `/home/user/.claude/agents/${name}.md`,
  ...(index === 0 ? { lead: true } : {}),
}));

const EMPTY_NOTES = {
  instructions: "",
  memory: "",
  goal: "",
  autoMemory: true,
  confirmMemory: true,
  threadModel: "",
  memoryPath: "/home/user/.claude/vzn/projects/acme/memory.md",
};

/** A Space after some use: a goal, a paragraph of instructions and memory at its 4 KB guideline. */
const SPACE_NOTES = {
  ...EMPTY_NOTES,
  goal: "Ship the acme web app's new billing flow by the end of the month.",
  instructions:
    "Use pnpm. Open one pull request per task and keep it small. Ask before touching the production database. Write user-facing copy in plain language.",
  memory: Array.from(
    { length: 40 },
    (_, i) => `- Decision ${i + 1}: the billing service lives in services/billing and uses Stripe.`,
  )
    .join("\n")
    .slice(0, 4096),
  threadModel: "claude-sonnet-5-5",
};

const MODS_GUIDE = "/home/user/.vzn/mods/README.md";

const modelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-5",
};

const vznAppend = (delegated: boolean) => {
  const { systemPrompt } = makeClaudeQueryOptions({
    delegated,
    modelSelection,
    nativeThreadId: "budget",
    resume: false,
    cwd: "/home/user/acme",
    mcpServers: { "t3-code": { type: "http", url: "http://127.0.0.1/mcp" } },
  });
  return typeof systemPrompt === "object" && "append" in systemPrompt
    ? (systemPrompt.append ?? "")
    : "";
};

export interface PromptPiece {
  readonly name: string;
  readonly text: string;
}

const piece = (name: string, text: string): PromptPiece => ({ name, text });

/** The text VZN adds to each kind of Claude thread, split into what it comes from. */
export function promptScenarios(): Record<string, ReadonlyArray<PromptPiece>> {
  const scenario = (
    thread: Parameters<typeof threadInstructions>[0]["thread"],
    notes: typeof EMPTY_NOTES,
    delegated = false,
    spaceMainChat = false,
  ) => {
    const agentText = threadInstructions({
      agents: CREW,
      thread,
      notes,
      modsGuidePath: MODS_GUIDE,
    });
    const spaceText = spaceMainChat ? SPACE_MAIN_CHAT_INSTRUCTIONS : "";
    const noCrew = threadInstructions({ agents: [], thread, notes, modsGuidePath: MODS_GUIDE });
    const noNotes = threadInstructions({
      agents: [],
      thread,
      notes: null,
      modsGuidePath: MODS_GUIDE,
    });
    return [
      piece(
        "VZN base instructions (runtime, PR linking, orchestration, tools)",
        vznAppend(delegated),
      ),
      piece(
        "Crew (handoff rule, crew list or persona)",
        agentText.slice(0, agentText.length - noCrew.length),
      ),
      piece(
        "Space notes (goal, instructions, memory)",
        noCrew.slice(0, noCrew.length - noNotes.length),
      ),
      piece("Mods and artifacts guidance", noNotes),
      ...(spaceMainChat
        ? [piece("Space main chat rules (lean, how to read updates)", spaceText)]
        : []),
    ];
  };
  return {
    "Plain chat": scenario({ title: "Fix the login bug", projectId: "acme" }, EMPTY_NOTES),
    "Space main chat": scenario(
      { title: "Coordinator", projectId: "acme", tags: ["vzn:coordinator", "agent:homelander"] },
      SPACE_NOTES,
      false,
      true,
    ),
    "Crew thread": scenario(
      {
        title: "[Walter] Fix the login bug",
        projectId: "acme",
        tags: ["vzn:coordinator", "agent:homelander"],
      },
      SPACE_NOTES,
      true,
    ),
  };
}

async function exactTokens(apiKey: string, system: string): Promise<number> {
  const response = await fetch("https://api.anthropic.com/v1/messages/count_tokens", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.PROMPT_BUDGET_MODEL ?? "claude-opus-5-5",
      system: system === "" ? "x" : system,
      messages: [{ role: "user", content: "x" }],
    }),
  });
  if (!response.ok)
    throw new Error(`count_tokens failed: ${response.status} ${await response.text()}`);
  const { input_tokens } = (await response.json()) as { input_tokens: number };
  return input_tokens;
}

if (import.meta.main) {
  const apiKey = process.argv.includes("--exact") ? process.env.ANTHROPIC_API_KEY : undefined;
  if (process.argv.includes("--exact") && !apiKey)
    throw new Error("--exact needs ANTHROPIC_API_KEY.");
  // count_tokens has a small fixed overhead; subtract it so each row is the piece alone.
  const floor = apiKey === undefined ? 0 : await exactTokens(apiKey, "");
  const count = async (text: string) =>
    text === ""
      ? 0
      : apiKey === undefined
        ? estimateTokens(text)
        : (await exactTokens(apiKey, text)) - floor;
  const label = apiKey === undefined ? "≈tokens" : "tokens";
  for (const [scenario, pieces] of Object.entries(promptScenarios())) {
    console.log(`\n${scenario}`);
    let total = 0;
    for (const { name, text } of pieces) {
      const tokens = await count(text);
      total += tokens;
      console.log(`  ${String(tokens).padStart(6)} ${label}  ${name}`);
    }
    console.log(`  ${String(total).padStart(6)} ${label}  total system prompt added by VZN`);
  }
  // Wakes stay in the Space main chat's history, so every later call re-reads each one.
  const wake = spaceUpdateWakeText([
    {
      threadId: ThreadId.make("t1"),
      title: "Fix the login bug",
      state: "done",
      detail: "Opened PR #12",
    },
  ]);
  console.log(`\nSpace update wake (one thread done)`);
  console.log(`  ${String(await count(wake)).padStart(6)} ${label}  per wake, kept in history`);
}
