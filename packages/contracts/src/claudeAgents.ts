import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * A Claude Code subagent: one Markdown file in `~/.claude/agents/<name>.md`. Claude Code
 * reads `name`, `description`, `model`, `color`, `tools` and `permissionMode`; it ignores
 * the keys VZN adds (`role`, `face`, `faceStyle`, `shape`, `accessory`, `portrait`, `lead`).
 */
export const ClaudeAgentName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/),
).annotate({ description: "Lowercase letters, digits and hyphens; also the file name." });
export type ClaudeAgentName = typeof ClaudeAgentName.Type;

export const ClaudeAgentDefinition = Schema.Struct({
  name: ClaudeAgentName,
  /** When Claude should use this agent. Claude Code needs it to pick the agent. */
  description: Schema.String.check(Schema.isMaxLength(2_000)),
  /** The agent's system prompt: the file's body. */
  prompt: Schema.String.check(Schema.isMaxLength(100_000)),
  model: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
  color: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  tools: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  permissionMode: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  role: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  face: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  /** The head shape a character face is drawn on: `boxed`, `rounded`, or a custom style's id. */
  faceStyle: Schema.optional(Schema.String.check(Schema.isMaxLength(48))),
  shape: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  accessory: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  /** A custom pixel portrait as JSON (a `PortraitSpec`); the file stores it as a YAML map. */
  portrait: Schema.optional(Schema.String.check(Schema.isMaxLength(16_000))),
  lead: Schema.optional(Schema.Boolean),
});
export type ClaudeAgentDefinition = typeof ClaudeAgentDefinition.Type;

export const ClaudeAgentFile = Schema.Struct({
  ...ClaudeAgentDefinition.fields,
  filePath: Schema.String,
});
export type ClaudeAgentFile = typeof ClaudeAgentFile.Type;

export const ClaudeAgentsListInput = Schema.Struct({});
export type ClaudeAgentsListInput = typeof ClaudeAgentsListInput.Type;

/** A face the user had Claude design, saved in `~/.vzn/faces/<id>.json` for any agent to wear. */
export const ClaudeCustomFace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** A `PortraitSpec` as JSON. */
  portrait: Schema.String,
});
export type ClaudeCustomFace = typeof ClaudeCustomFace.Type;

/** A face style the user drew or had Claude design, saved in `~/.vzn/styles/<id>.json`. */
export const ClaudeFaceStyle = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** 24 rows of 24 characters: `f` face, `e` ear, `n` neck, `.` empty. */
  rows: Schema.Array(Schema.String),
});
export type ClaudeFaceStyle = typeof ClaudeFaceStyle.Type;

export const ClaudeAgentsListResult = Schema.Struct({
  directory: Schema.String,
  agents: Schema.Array(ClaudeAgentFile),
  faces: Schema.Array(ClaudeCustomFace).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  facesDirectory: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  styles: Schema.Array(ClaudeFaceStyle).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  stylesDirectory: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type ClaudeAgentsListResult = typeof ClaudeAgentsListResult.Type;

export const ClaudeAgentsSaveInput = Schema.Struct({
  agent: ClaudeAgentDefinition,
  /** The agent's name before this save, when it is being renamed. */
  previousName: Schema.optional(ClaudeAgentName),
});
export type ClaudeAgentsSaveInput = typeof ClaudeAgentsSaveInput.Type;

export const ClaudeAgentsSaveResult = Schema.Struct({ agent: ClaudeAgentFile });
export type ClaudeAgentsSaveResult = typeof ClaudeAgentsSaveResult.Type;

export const ClaudeAgentsRemoveInput = Schema.Struct({ name: ClaudeAgentName });
export type ClaudeAgentsRemoveInput = typeof ClaudeAgentsRemoveInput.Type;

export const ClaudeAgentsRemoveResult = Schema.Struct({ removed: Schema.Boolean });
export type ClaudeAgentsRemoveResult = typeof ClaudeAgentsRemoveResult.Type;

export class ClaudeAgentsError extends Schema.TaggedError<ClaudeAgentsError>()(
  "ClaudeAgentsError",
  { message: Schema.String },
) {}

const emptyText = Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("")));

/** A project's settings outside its notes; an empty model means the agent's own. */
export const ClaudeProjectPreferences = Schema.Struct({
  goal: emptyText,
  autoMemory: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  coordinatorModel: emptyText,
  threadModel: emptyText,
});

/** A project's standing instructions, memory and settings, which every agent in it reads. */
export const ClaudeProjectNotes = Schema.Struct({
  instructions: Schema.String,
  memory: Schema.String,
  ...ClaudeProjectPreferences.fields,
});
export type ClaudeProjectNotes = typeof ClaudeProjectNotes.Type;

export const ClaudeProjectNotesGetInput = Schema.Struct({
  projectId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
});
export type ClaudeProjectNotesGetInput = typeof ClaudeProjectNotesGetInput.Type;

export const ClaudeProjectNotesSetInput = Schema.Struct({
  ...ClaudeProjectNotesGetInput.fields,
  ...ClaudeProjectNotes.fields,
});
export type ClaudeProjectNotesSetInput = typeof ClaudeProjectNotesSetInput.Type;
