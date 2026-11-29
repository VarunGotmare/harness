import * as Schema from "effect/Schema";

/**
 * The Claude Code plugins, MCP servers and Claude desktop app connectors installed on the host.
 * VZN reads and changes them through the `claude` CLI and the same files Claude uses, so a change
 * made in either app shows up in the other.
 */
export const ClaudePluginComponents = Schema.Struct({
  skills: Schema.Number,
  agents: Schema.Number,
  commands: Schema.Number,
  hooks: Schema.Boolean,
  mcpServers: Schema.Array(Schema.String),
});
export type ClaudePluginComponents = typeof ClaudePluginComponents.Type;

export const ClaudeInstalledPlugin = Schema.Struct({
  /** `name@marketplace`, the id the CLI takes. */
  id: Schema.String,
  name: Schema.String,
  marketplace: Schema.String,
  version: Schema.String,
  scope: Schema.String,
  enabled: Schema.Boolean,
  description: Schema.String,
  author: Schema.optional(Schema.String),
  homepage: Schema.optional(Schema.String),
  installPath: Schema.optional(Schema.String),
  hasOptions: Schema.Boolean,
  components: ClaudePluginComponents,
});
export type ClaudeInstalledPlugin = typeof ClaudeInstalledPlugin.Type;

export const ClaudeAvailablePlugin = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  marketplace: Schema.String,
  description: Schema.String,
  version: Schema.optional(Schema.String),
});
export type ClaudeAvailablePlugin = typeof ClaudeAvailablePlugin.Type;

export const ClaudeMarketplace = Schema.Struct({
  name: Schema.String,
  source: Schema.String,
});
export type ClaudeMarketplace = typeof ClaudeMarketplace.Type;

/**
 * Where a server is configured. `user` and `local` live in `~/.claude.json`; `plugin` comes with a
 * plugin; `claudeai` is a connector added on claude.ai; `desktop` is the Claude desktop app's own
 * config.
 */
export const ClaudeMcpScope = Schema.Literals([
  "user",
  "local",
  "project",
  "plugin",
  "claudeai",
  "desktop",
]);
export type ClaudeMcpScope = typeof ClaudeMcpScope.Type;

export const ClaudeMcpServer = Schema.Struct({
  /** Unique in the list: scope, project and name. */
  key: Schema.String,
  name: Schema.String,
  scope: ClaudeMcpScope,
  transport: Schema.String,
  /** The command line or URL. */
  target: Schema.String,
  enabled: Schema.Boolean,
  /** The server's JSON as it is stored; absent when VZN can't edit it (plugins, claude.ai). */
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  projectPath: Schema.optional(Schema.String),
  plugin: Schema.optional(Schema.String),
});
export type ClaudeMcpServer = typeof ClaudeMcpServer.Type;

/** A Claude desktop app extension (`.mcpb`), with its switch and user settings. */
export const ClaudeDesktopExtension = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  version: Schema.String,
  enabled: Schema.Boolean,
  /** The manifest's `user_config` fields. */
  options: Schema.Record(Schema.String, Schema.Unknown),
  values: Schema.Record(Schema.String, Schema.Unknown),
});
export type ClaudeDesktopExtension = typeof ClaudeDesktopExtension.Type;

export const VznPluginsListInput = Schema.Struct({});
export type VznPluginsListInput = typeof VznPluginsListInput.Type;

export const VznPluginsListResult = Schema.Struct({
  cli: Schema.Struct({
    available: Schema.Boolean,
    version: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
  plugins: Schema.Array(ClaudeInstalledPlugin),
  available: Schema.Array(ClaudeAvailablePlugin),
  marketplaces: Schema.Array(ClaudeMarketplace),
  servers: Schema.Array(ClaudeMcpServer),
  extensions: Schema.Array(ClaudeDesktopExtension),
  desktopConfigPath: Schema.String,
  /** Changes when any watched config file changes; compare with `vznPlugins.fingerprint`. */
  fingerprint: Schema.String,
});
export type VznPluginsListResult = typeof VznPluginsListResult.Type;

export const VznPluginsFingerprintInput = Schema.Struct({});
export type VznPluginsFingerprintInput = typeof VznPluginsFingerprintInput.Type;

export const VznPluginsFingerprintResult = Schema.Struct({ fingerprint: Schema.String });
export type VznPluginsFingerprintResult = typeof VznPluginsFingerprintResult.Type;

export const VznMcpStatusInput = Schema.Struct({});
export type VznMcpStatusInput = typeof VznMcpStatusInput.Type;

/** `claude mcp list` health per server name, as Claude Code names them. */
export const VznMcpStatusResult = Schema.Struct({
  statuses: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      state: Schema.Literals(["connected", "failed", "needsAuth", "pending", "unknown"]),
      detail: Schema.String,
    }),
  ),
  checkedAt: Schema.String,
});
export type VznMcpStatusResult = typeof VznMcpStatusResult.Type;

export const VznPluginOptionsInput = Schema.Struct({ pluginId: Schema.String });
export type VznPluginOptionsInput = typeof VznPluginOptionsInput.Type;

/** A plugin's options as `claude plugin configure --json` reports them. */
export const VznPluginOptionsResult = Schema.Struct({
  schema: Schema.Record(Schema.String, Schema.Unknown),
  values: Schema.Record(Schema.String, Schema.Unknown),
});
export type VznPluginOptionsResult = typeof VznPluginOptionsResult.Type;

const McpConfig = Schema.Record(Schema.String, Schema.Unknown);

export const VznPluginsAction = Schema.Union([
  Schema.TaggedStruct("pluginEnable", { pluginId: Schema.String, enabled: Schema.Boolean }),
  Schema.TaggedStruct("pluginInstall", { pluginId: Schema.String }),
  Schema.TaggedStruct("pluginUninstall", { pluginId: Schema.String }),
  Schema.TaggedStruct("pluginUpdate", { pluginId: Schema.String }),
  Schema.TaggedStruct("pluginConfigure", {
    pluginId: Schema.String,
    values: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.TaggedStruct("marketplaceAdd", { source: Schema.String }),
  Schema.TaggedStruct("marketplaceRemove", { name: Schema.String }),
  Schema.TaggedStruct("marketplaceUpdate", { name: Schema.optional(Schema.String) }),
  /** Adds or replaces a server; `previousName` renames. */
  Schema.TaggedStruct("mcpSave", {
    scope: Schema.Literals(["user", "local", "desktop"]),
    name: Schema.String,
    previousName: Schema.optional(Schema.String),
    projectPath: Schema.optional(Schema.String),
    config: McpConfig,
  }),
  Schema.TaggedStruct("mcpRemove", {
    scope: Schema.Literals(["user", "local", "desktop"]),
    name: Schema.String,
    projectPath: Schema.optional(Schema.String),
  }),
  /** Off moves the server out of Claude's config into VZN's, so it is off in both apps. */
  Schema.TaggedStruct("mcpEnable", {
    scope: Schema.Literals(["user", "local", "desktop"]),
    name: Schema.String,
    projectPath: Schema.optional(Schema.String),
    enabled: Schema.Boolean,
  }),
  Schema.TaggedStruct("extensionUpdate", {
    id: Schema.String,
    enabled: Schema.optional(Schema.Boolean),
    values: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
]);
export type VznPluginsAction = typeof VznPluginsAction.Type;

export const VznPluginsRunInput = Schema.Struct({ action: VznPluginsAction });
export type VznPluginsRunInput = typeof VznPluginsRunInput.Type;

export const VznPluginsRunResult = Schema.Struct({ message: Schema.String });
export type VznPluginsRunResult = typeof VznPluginsRunResult.Type;

export class VznPluginsError extends Schema.TaggedError<VznPluginsError>()("VznPluginsError", {
  message: Schema.String,
}) {}
