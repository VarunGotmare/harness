import type { HookCallback, HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";

/**
 * Crew agents live in ~/.claude/agents, so Claude Code also offers them as native `Agent`
 * subagent types. A persona run that way stays hidden inside the caller's turn: no thread, no
 * Activity entry, no handoff board card. This turns every such call back into `delegate_task`.
 */
export interface CrewMember {
  readonly name: string;
}

const label = (name: string) =>
  name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalize = (value: unknown) =>
  typeof value === "string"
    ? value
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, "-")
    : "";

/** The crew member a native subagent call runs as or for, or undefined when it is plain work. */
export function crewMemberForSubagent(
  crew: ReadonlyArray<CrewMember>,
  toolInput: unknown,
): CrewMember | undefined {
  if (crew.length === 0 || toolInput === null || typeof toolInput !== "object") return undefined;
  const input = toolInput as Record<string, unknown>;
  const type = normalize(input.subagent_type);
  const byType = crew.find((member) => member.name === type);
  if (byType !== undefined) return byType;
  const description = typeof input.description === "string" ? input.description : "";
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  return crew.find((member) => {
    const name = escape(label(member.name)).replace(/ /g, "[\\s-]+");
    // The short description names whom the run is for ("Thanos security audit", "[Thanos] ...").
    if (new RegExp(`(^|[^\\w])${name}([^\\w]|$)`, "i").test(description)) return true;
    // A prompt that casts the subagent as the persona.
    return new RegExp(
      `\\b(you are|you're|act(ing)? as|(?<!such )as|in the role of|persona of|playing)\\s+${name}\\b|\\b${name}(['’]s)?\\s+persona\\b`,
      "i",
    ).test(prompt);
  });
}

function crewHandoffDenial(
  member: CrewMember,
  options: { readonly delegateAvailable: boolean },
): string {
  const name = label(member.name);
  if (!options.delegateAvailable) {
    return `Blocked by VZN: work for ${name} must be handed off with delegate_task so it shows as its own thread in Activity, and delegate_task is not available in this thread. Do not run ${name} as a sub-agent or do the work as ${name} yourself. Tell the user you could not hand this to ${name} here, and stop.`;
  }
  return `Blocked by VZN: ${name} is a crew agent, and crew work never runs as a hidden sub-agent. Hand it to them with delegate_task instead, titled "[${name}] <short task name>" (load it with tool_search first if needed), so it becomes a ${name} thread the user can see in Activity and on the handoff board. Then show the handoff to the user with a \`vzn-card\` handoff block naming ${name} and the task.`;
}

// "Task" is the tool's name in older Claude Code builds.
const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(["Agent", "Task"]);

/** PreToolUse hooks that deny native `Agent` runs of a crew persona; none when there is no crew. */
export function crewHandoffGuardHooks(
  crew: ReadonlyArray<CrewMember>,
  options: { readonly delegateAvailable: boolean },
): HookCallbackMatcher[] {
  if (crew.length === 0) return [];
  const guard: HookCallback = (hookInput) => {
    const member =
      hookInput.hook_event_name === "PreToolUse" && SUBAGENT_TOOLS.has(hookInput.tool_name)
        ? crewMemberForSubagent(crew, hookInput.tool_input)
        : undefined;
    return Promise.resolve(
      member === undefined
        ? {}
        : {
            hookSpecificOutput: {
              hookEventName: "PreToolUse" as const,
              permissionDecision: "deny" as const,
              permissionDecisionReason: crewHandoffDenial(member, options),
            },
          },
    );
  };
  return [{ matcher: "^(Agent|Task)$", hooks: [guard] }];
}
