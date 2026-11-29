import * as Schema from "effect/Schema";

/**
 * First-run setup of Claude Code on the host. VZN runs Claude's own installer in the background
 * and hands sign-in to `claude auth login`, so Claude Code keeps its credentials and VZN never
 * sees them.
 */
export const VznClaudeSetupPhase = Schema.Literals([
  "idle",
  "checking",
  "installingGit",
  "installingClaude",
  "signingIn",
  "done",
  "failed",
]);
export type VznClaudeSetupPhase = typeof VznClaudeSetupPhase.Type;

export const VznClaudeSetupStatus = Schema.Struct({
  phase: VznClaudeSetupPhase,
  platform: Schema.String,
  installed: Schema.Boolean,
  version: Schema.optional(Schema.String),
  signedIn: Schema.Boolean,
  email: Schema.optional(Schema.String),
  /** Windows only: Claude Code needs Git for Windows. */
  needsGit: Schema.Boolean,
  /** The sign-in page Claude opened, to open again if the browser did not come up. */
  signInUrl: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  /** The last lines the installer or sign-in printed. */
  log: Schema.Array(Schema.String),
});
export type VznClaudeSetupStatus = typeof VznClaudeSetupStatus.Type;

export const VznClaudeSetupAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("status") }),
  /** Checks the host again. */
  Schema.Struct({ type: Schema.Literal("check") }),
  /** Installs whatever is missing, then starts sign-in. */
  Schema.Struct({ type: Schema.Literal("setUp") }),
  Schema.Struct({ type: Schema.Literal("signIn") }),
  Schema.Struct({ type: Schema.Literal("cancel") }),
  /** Passes the code Claude's sign-in page shows to `claude auth login` when its callback fails. */
  Schema.Struct({ type: Schema.Literal("submitCode"), code: Schema.String }),
]);
export type VznClaudeSetupAction = typeof VznClaudeSetupAction.Type;

export const VznClaudeSetupInput = Schema.Struct({ action: VznClaudeSetupAction });
export type VznClaudeSetupInput = typeof VznClaudeSetupInput.Type;

export class VznClaudeSetupError extends Schema.TaggedError<VznClaudeSetupError>()(
  "VznClaudeSetupError",
  { message: Schema.String },
) {}
