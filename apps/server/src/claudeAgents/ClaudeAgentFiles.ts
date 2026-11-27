import {
  ClaudeAgentsError,
  type ClaudeAgentDefinition,
  type ClaudeAgentFile,
  type ClaudeAgentsListResult,
  type ClaudeAgentsRemoveInput,
  type ClaudeAgentsSaveInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Written in this order so the file reads like Claude Code's own `/agents` output.
const KNOWN_KEYS = [
  "name",
  "description",
  "model",
  "color",
  "tools",
  "permissionMode",
  "role",
  "face",
  "lead",
] as const;

const fail = (message: string) => new ClaudeAgentsError({ message });

function splitFile(contents: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = FRONTMATTER.exec(contents);
  if (!match) return { frontmatter: {}, body: contents };
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1] ?? "");
  } catch {
    parsed = null;
  }
  const frontmatter =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  return { frontmatter, body: contents.slice(match[0].length) };
}

const text = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : undefined;

/** Reads one agent file; files without a valid `name` are not agents Claude Code can run. */
export function parseClaudeAgentFile(
  contents: string,
  filePath: string,
  fallbackName: string,
): ClaudeAgentFile | null {
  const { frontmatter, body } = splitFile(contents);
  const name = text(frontmatter.name)?.trim() ?? fallbackName;
  if (!NAME.test(name)) return null;
  const optional = (key: string) => {
    const value = text(frontmatter[key])?.trim();
    return value ? value : undefined;
  };
  const model = optional("model");
  const color = optional("color");
  const tools = optional("tools");
  const permissionMode = optional("permissionMode");
  const role = optional("role");
  const face = optional("face");
  return {
    name,
    description: text(frontmatter.description)?.trim() ?? "",
    prompt: body.replace(/^\r?\n/, "").trimEnd(),
    ...(model ? { model } : {}),
    ...(color ? { color } : {}),
    ...(tools ? { tools } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(role ? { role } : {}),
    ...(face ? { face } : {}),
    ...(frontmatter.lead === true ? { lead: true } : {}),
    filePath,
  };
}

/** Writes the agent over `existing`, keeping any frontmatter keys VZN does not manage. */
export function renderClaudeAgentFile(agent: ClaudeAgentDefinition, existing: string | null) {
  const kept = existing === null ? {} : splitFile(existing).frontmatter;
  const frontmatter: Record<string, unknown> = {};
  for (const key of KNOWN_KEYS) {
    const value = agent[key];
    if (value === undefined || value === "" || value === false) continue;
    frontmatter[key] = value;
  }
  for (const [key, value] of Object.entries(kept)) {
    if (!(KNOWN_KEYS as ReadonlyArray<string>).includes(key)) frontmatter[key] = value;
  }
  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n\n${agent.prompt.trim()}\n`;
}

const agentsDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* resolveClaudeHomePath({ homePath: "" }, process.env);
  return path.join(home, "agents");
});

const readOptional = (fileSystem: FileSystem.FileSystem, filePath: string) =>
  fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => null));

export const listClaudeAgents = Effect.fn("ClaudeAgentFiles.list")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* agentsDirectory;
  const entries = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const agents: ClaudeAgentFile[] = [];
  for (const entry of entries.toSorted()) {
    if (!entry.endsWith(".md")) continue;
    const filePath = path.join(directory, entry);
    const contents = yield* readOptional(fileSystem, filePath);
    if (contents === null) continue;
    const agent = parseClaudeAgentFile(contents, filePath, entry.slice(0, -3));
    if (agent) agents.push(agent);
  }
  return { directory, agents } satisfies ClaudeAgentsListResult;
});

export const saveClaudeAgent = Effect.fn("ClaudeAgentFiles.save")(function* (
  input: ClaudeAgentsSaveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* agentsDirectory;
  const { agent } = input;
  if (!NAME.test(agent.name)) return yield* fail("Agent names use lowercase letters and hyphens.");
  if (agent.description.trim().length === 0) {
    return yield* fail("Claude Code needs a description to know when to use the agent.");
  }
  const filePath = path.join(directory, `${agent.name}.md`);
  const previousPath =
    input.previousName && input.previousName !== agent.name
      ? path.join(directory, `${input.previousName}.md`)
      : null;
  if (previousPath !== null && (yield* readOptional(fileSystem, filePath)) !== null) {
    return yield* fail(`An agent named ${agent.name} already exists.`);
  }
  const existing = yield* readOptional(fileSystem, previousPath ?? filePath);
  const contents = renderClaudeAgentFile(agent, existing);
  yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(
    Effect.andThen(fileSystem.writeFileString(filePath, contents)),
    Effect.mapError(() => fail(`Couldn't write ${filePath}.`)),
  );
  if (previousPath !== null) {
    yield* fileSystem.remove(previousPath).pipe(Effect.ignore);
  }
  return { agent: parseClaudeAgentFile(contents, filePath, agent.name)! };
});

export const removeClaudeAgent = Effect.fn("ClaudeAgentFiles.remove")(function* (
  input: ClaudeAgentsRemoveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* agentsDirectory;
  if (!NAME.test(input.name)) return { removed: false };
  const removed = yield* fileSystem.remove(path.join(directory, `${input.name}.md`)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return { removed };
});
