import * as Schema from "effect/Schema";

/**
 * A mod is something a user built on top of VZN: a sidebar panel (a sandboxed HTML page), a theme,
 * or a voice visualizer. Each is a folder `~/.claude/vzn/mods/<id>/` holding `mod.json` and, for
 * panels, `index.html`. Agents create mods by writing those files.
 */
export const VznModId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/)).annotate(
  { description: "Lowercase letters, digits and hyphens; also the folder name." },
);
export type VznModId = typeof VznModId.Type;

export const VznModKind = Schema.Literals(["panel", "theme", "visualizer"]);
export type VznModKind = typeof VznModKind.Type;

export const VznModSettings = Schema.Struct({
  enabled: Schema.Boolean,
  pinned: Schema.Boolean,
  order: Schema.Number,
});
export type VznModSettings = typeof VznModSettings.Type;

export const VznMod = Schema.Struct({
  id: VznModId,
  name: Schema.String,
  description: Schema.String,
  kind: VznModKind,
  icon: Schema.optional(Schema.String),
  ...VznModSettings.fields,
  /** Free-form settings the mod's kind reads, such as a theme's colour tokens. */
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  directory: Schema.String,
  updatedAt: Schema.optional(Schema.String),
});
export type VznMod = typeof VznMod.Type;

export const VznModsListInput = Schema.Struct({});
export type VznModsListInput = typeof VznModsListInput.Type;

export const VznModsListResult = Schema.Struct({
  directory: Schema.String,
  mods: Schema.Array(VznMod),
});
export type VznModsListResult = typeof VznModsListResult.Type;

export const VznModsReadInput = Schema.Struct({ id: VznModId });
export type VznModsReadInput = typeof VznModsReadInput.Type;

/** A panel's page; null when the file is missing or too large to show. */
export const VznModsReadResult = Schema.Struct({ html: Schema.NullOr(Schema.String) });
export type VznModsReadResult = typeof VznModsReadResult.Type;

/** Changes a mod's switches and place in the sidebar; its content stays as the agent wrote it. */
export const VznModsUpdateInput = Schema.Struct({
  id: VznModId,
  enabled: Schema.optional(Schema.Boolean),
  pinned: Schema.optional(Schema.Boolean),
  order: Schema.optional(Schema.Number),
});
export type VznModsUpdateInput = typeof VznModsUpdateInput.Type;

export const VznModsUpdateResult = Schema.Struct({ updated: Schema.Boolean });
export type VznModsUpdateResult = typeof VznModsUpdateResult.Type;

export const VznModsRemoveInput = Schema.Struct({ id: VznModId });
export type VznModsRemoveInput = typeof VznModsRemoveInput.Type;

export const VznModsRemoveResult = Schema.Struct({ removed: Schema.Boolean });
export type VznModsRemoveResult = typeof VznModsRemoveResult.Type;

export class VznModsError extends Schema.TaggedError<VznModsError>()("VznModsError", {
  message: Schema.String,
}) {}
