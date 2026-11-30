// @effect-diagnostics nodeBuiltinImport:off - Pipes stdin into the claude CLI and swaps JSON files Claude reads in one rename.
import {
  VznPluginsError,
  type ClaudeAvailablePlugin,
  type ClaudeDesktopExtension,
  type ClaudeInstalledPlugin,
  type ClaudeMarketplace,
  type ClaudeMcpServer,
  type ClaudePluginComponents,
  type VznMcpStatusResult,
  type VznPluginOptionsResult,
  type VznPluginsAction,
  type VznPluginsListResult,
} from "@t3tools/contracts";
import { ClaudeSettings, type ServerSettings } from "@t3tools/contracts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { vznHomeDirectory } from "../vznHome.ts";

import {
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "../provider/Drivers/ClaudeHome.ts";

/** How to run the host's `claude`: the binary VZN chats use and their environment. */
export interface ClaudeCli {
  readonly command: string;
  readonly env: NodeJS.ProcessEnv;
  /** `~/.claude`, or the configured Claude home. */
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** The Claude desktop app's data folder. */
  readonly desktopDirectory: string;
}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const fail = (message: string) => new VznPluginsError({ message });

const PLUGIN_ID = /^[\w.-]+(@[\w.-]+)?$/;
const MCP_NAME = /^[\w.-]{1,64}$/;
// Passed as an argument, and through a shell on Windows, so only characters a source needs.
const MARKETPLACE_SOURCE = /^[\w.@:/~\\#+-]{1,300}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

interface CliOutput {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(
  cli: ClaudeCli,
  args: ReadonlyArray<string>,
  options: { readonly stdin?: string; readonly cwd?: string; readonly timeoutMs?: number } = {},
) {
  return Effect.callback<CliOutput, VznPluginsError>((resume) => {
    const child = NodeChildProcess.execFile(
      cli.command,
      [...args],
      {
        env: cli.env,
        cwd: options.cwd ?? NodeOS.homedir(),
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        shell: cli.platform === "win32" && !/\.exe$/i.test(cli.command),
      },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          resume(
            Effect.fail(
              fail(
                error.code === "ENOENT"
                  ? "Claude Code isn't installed, or VZN can't find the claude command."
                  : error.killed
                    ? "Claude Code took too long to answer."
                    : error.message,
              ),
            ),
          );
          return;
        }
        resume(
          Effect.succeed({
            code: typeof error?.code === "number" ? error.code : 0,
            stdout: String(stdout),
            stderr: String(stderr),
          }),
        );
      },
    );
    if (options.stdin !== undefined) child.stdin?.end(options.stdin);
    else child.stdin?.end();
    return Effect.sync(() => child.kill());
  });
}

/** Runs a command that changes something; a non-zero exit becomes the CLI's own message. */
const runChange = Effect.fn("ClaudePluginManager.runChange")(function* (
  cli: ClaudeCli,
  args: ReadonlyArray<string>,
  options: { readonly stdin?: string; readonly cwd?: string; readonly timeoutMs?: number } = {},
) {
  const output = yield* runCli(cli, args, options);
  const text = stripAnsi(`${output.stdout}\n${output.stderr}`).trim();
  if (output.code !== 0) return yield* fail(text || `claude ${args.join(" ")} failed.`);
  return text;
});

const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, "");

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const readJson = (path: string) =>
  Effect.promise(() =>
    NodeFSP.readFile(path, "utf8").then(
      (text) => parseJson(text),
      () => undefined,
    ),
  );

const writeJson = (path: string, value: unknown) =>
  Effect.tryPromise({
    try: async () => {
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
      // Write beside and rename, so an app reading the file never sees half of it.
      const temporary = `${path}.vzn.tmp`;
      // @effect-diagnostics-next-line globalJsonInEffect:off - plain parsed JSON, so it can't throw.
      await NodeFSP.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
      await NodeFSP.rename(temporary, path);
    },
    catch: () => fail(`Couldn't write ${path}.`),
  });

const listDir = (path: string) =>
  Effect.promise(() => NodeFSP.readdir(path, { withFileTypes: true }).catch(() => []));

const mtime = (path: string) =>
  Effect.promise(() =>
    NodeFSP.stat(path).then(
      (stat) => String(stat.mtimeMs),
      () => "-",
    ),
  );

/** `~/.claude.json` sits beside `~/.claude`, or inside a custom `CLAUDE_CONFIG_DIR`. */
function claudeStatePath(cli: Pick<ClaudeCli, "home">) {
  const defaultHome = NodePath.join(NodeOS.homedir(), ".claude");
  return NodePath.resolve(cli.home) === NodePath.resolve(defaultHome)
    ? NodePath.join(NodeOS.homedir(), ".claude.json")
    : NodePath.join(cli.home, ".claude.json");
}

/** The Claude desktop app's data folder. */
function claudeDesktopDirectory(platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
  if (platform === "darwin") {
    return NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Claude");
  }
  if (platform === "win32") {
    return NodePath.join(
      env.APPDATA ?? NodePath.join(NodeOS.homedir(), "AppData", "Roaming"),
      "Claude",
    );
  }
  return NodePath.join(NodeOS.homedir(), ".config", "Claude");
}

const desktopConfigPath = (cli: ClaudeCli) =>
  NodePath.join(cli.desktopDirectory, "claude_desktop_config.json");
const extensionsDirectory = (cli: ClaudeCli) =>
  NodePath.join(cli.desktopDirectory, "Claude Extensions");
const extensionSettingsDirectory = (cli: ClaudeCli) =>
  NodePath.join(cli.desktopDirectory, "Claude Extensions Settings");
// VZN's own folder, so turning a server off never loses its settings.
const parkedPath = Effect.map(vznHomeDirectory, (home) =>
  NodePath.join(home, "connectors", "off.json"),
);

type EditableScope = "user" | "local" | "desktop";
interface ParkedServer {
  readonly scope: EditableScope;
  readonly name: string;
  readonly projectPath?: string;
  readonly config: Record<string, unknown>;
}

const readParked = Effect.fnUntraced(function* () {
  const parsed = yield* readJson(yield* parkedPath);
  const entries = isRecord(parsed) && Array.isArray(parsed.servers) ? parsed.servers : [];
  return entries.flatMap((entry): ParkedServer[] => {
    if (!isRecord(entry) || !isRecord(entry.config) || typeof entry.name !== "string") return [];
    const scope = entry.scope === "local" || entry.scope === "desktop" ? entry.scope : "user";
    const projectPath = str(entry.projectPath);
    return [
      { scope, name: entry.name, config: entry.config, ...(projectPath ? { projectPath } : {}) },
    ];
  });
});

const sameServer = (
  a: { scope: string; name: string; projectPath?: string | undefined },
  b: { scope: string; name: string; projectPath?: string | undefined },
) => a.scope === b.scope && a.name === b.name && (a.projectPath ?? "") === (b.projectPath ?? "");

export function describeMcpConfig(config: Record<string, unknown>) {
  const url = str(config.url);
  const type = str(config.type) ?? (url ? "http" : "stdio");
  if (url) return { transport: type, target: url };
  const args = Array.isArray(config.args)
    ? config.args.filter((arg) => typeof arg === "string")
    : [];
  return { transport: type, target: [str(config.command) ?? "", ...args].join(" ").trim() };
}

function mcpServer(
  input: Omit<ClaudeMcpServer, "key" | "transport" | "target">,
  config: Record<string, unknown>,
): ClaudeMcpServer {
  return {
    ...input,
    key: [input.scope, input.projectPath ?? input.plugin ?? "", input.name].join("|"),
    ...describeMcpConfig(config),
  };
}

const countEntries = (
  entries: ReadonlyArray<{ name: string; isDirectory(): boolean }>,
  md: boolean,
) => entries.filter((entry) => (md ? entry.name.endsWith(".md") : entry.isDirectory())).length;

const readPluginDetails = Effect.fnUntraced(function* (installPath: string | undefined) {
  const empty: ClaudePluginComponents = {
    skills: 0,
    agents: 0,
    commands: 0,
    hooks: false,
    mcpServers: [],
  };
  if (!installPath) return { manifest: {} as Record<string, unknown>, components: empty, mcp: {} };
  const manifestValue = yield* readJson(
    NodePath.join(installPath, ".claude-plugin", "plugin.json"),
  );
  const manifest = isRecord(manifestValue) ? manifestValue : {};
  const mcpFile = yield* readJson(NodePath.join(installPath, ".mcp.json"));
  const mcpSource = isRecord(manifest.mcpServers)
    ? manifest.mcpServers
    : isRecord(mcpFile)
      ? isRecord(mcpFile.mcpServers)
        ? mcpFile.mcpServers
        : mcpFile
      : {};
  const mcp = Object.fromEntries(
    Object.entries(mcpSource).filter((entry): entry is [string, Record<string, unknown>] =>
      isRecord(entry[1]),
    ),
  );
  const hooksFile = yield* readJson(NodePath.join(installPath, "hooks", "hooks.json"));
  return {
    manifest,
    mcp,
    components: {
      skills: countEntries(yield* listDir(NodePath.join(installPath, "skills")), false),
      agents: countEntries(yield* listDir(NodePath.join(installPath, "agents")), true),
      commands: countEntries(yield* listDir(NodePath.join(installPath, "commands")), true),
      hooks: hooksFile !== undefined || isRecord(manifest.hooks),
      mcpServers: Object.keys(mcp),
    } satisfies ClaudePluginComponents,
  };
});

function marketplaceSource(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return "";
  return str(value.repo) ?? str(value.url) ?? str(value.path) ?? str(value.source) ?? "";
}

const readDesktopExtensions = Effect.fnUntraced(function* (cli: ClaudeCli) {
  const extensions: ClaudeDesktopExtension[] = [];
  for (const entry of yield* listDir(extensionsDirectory(cli))) {
    if (!entry.isDirectory()) continue;
    const manifest = yield* readJson(
      NodePath.join(extensionsDirectory(cli), entry.name, "manifest.json"),
    );
    if (!isRecord(manifest)) continue;
    const settings = yield* readJson(
      NodePath.join(extensionSettingsDirectory(cli), `${entry.name}.json`),
    );
    extensions.push({
      id: entry.name,
      name: str(manifest.display_name) ?? str(manifest.name) ?? entry.name,
      description: str(manifest.description) ?? "",
      version: str(manifest.version) ?? "",
      enabled: !isRecord(settings) || settings.isEnabled !== false,
      options: isRecord(manifest.user_config) ? manifest.user_config : {},
      values: isRecord(settings) && isRecord(settings.userConfig) ? settings.userConfig : {},
    });
  }
  return extensions.toSorted((a, b) => a.name.localeCompare(b.name));
});

/** Cheap: file times only. The page re-reads the full list when this changes. */
export const pluginsFingerprint = Effect.fn("ClaudePluginManager.fingerprint")(function* (
  cli: ClaudeCli,
) {
  const parts = yield* Effect.forEach(
    [
      claudeStatePath(cli),
      NodePath.join(cli.home, "settings.json"),
      NodePath.join(cli.home, "plugins"),
      NodePath.join(cli.home, "plugins", "installed_plugins.json"),
      NodePath.join(cli.home, "plugins", "known_marketplaces.json"),
      yield* parkedPath,
      desktopConfigPath(cli),
      extensionsDirectory(cli),
      extensionSettingsDirectory(cli),
    ],
    mtime,
  );
  return parts.join(":");
});

export const listPlugins = Effect.fn("ClaudePluginManager.list")(function* (cli: ClaudeCli) {
  const fingerprint = yield* pluginsFingerprint(cli);
  const [versionOutput, pluginOutput, marketplaceOutput] = yield* Effect.all(
    [
      runCli(cli, ["--version"], { timeoutMs: 20_000 }).pipe(Effect.result),
      runCli(cli, ["plugin", "list", "--json", "--available"]).pipe(Effect.result),
      runCli(cli, ["plugin", "marketplace", "list", "--json"]).pipe(Effect.result),
    ],
    { concurrency: "unbounded" },
  );

  const cliError =
    versionOutput._tag === "Failure"
      ? versionOutput.failure.message
      : versionOutput.success.code !== 0
        ? stripAnsi(versionOutput.success.stderr).trim() || "claude --version failed."
        : undefined;
  const version =
    versionOutput._tag === "Success"
      ? /\d+\.\d+\.\d+\S*/.exec(versionOutput.success.stdout)?.[0]
      : undefined;

  const pluginJson =
    pluginOutput._tag === "Success" ? parseJson(pluginOutput.success.stdout) : undefined;
  const installedRaw = isRecord(pluginJson)
    ? pluginJson.installed
    : Array.isArray(pluginJson)
      ? pluginJson
      : [];
  const availableRaw = isRecord(pluginJson) ? pluginJson.available : [];

  const plugins: ClaudeInstalledPlugin[] = [];
  const pluginServers: ClaudeMcpServer[] = [];
  for (const entry of Array.isArray(installedRaw) ? installedRaw : []) {
    if (!isRecord(entry) || typeof entry.id !== "string") continue;
    const [name = entry.id, marketplace = ""] = entry.id.split("@");
    const installPath = str(entry.installPath);
    const details = yield* readPluginDetails(installPath);
    const author = isRecord(details.manifest.author)
      ? str(details.manifest.author.name)
      : str(details.manifest.author);
    const homepage = str(details.manifest.homepage) ?? str(details.manifest.repository);
    const enabled = entry.enabled !== false;
    plugins.push({
      id: entry.id,
      name: str(details.manifest.name) ?? name,
      marketplace,
      version: str(entry.version) ?? str(details.manifest.version) ?? "",
      scope: str(entry.scope) ?? "user",
      enabled,
      description: str(details.manifest.description) ?? "",
      ...(author ? { author } : {}),
      ...(homepage ? { homepage } : {}),
      ...(installPath ? { installPath } : {}),
      hasOptions: entry.hasUserConfig === true || isRecord(details.manifest.userConfig),
      components: details.components,
    });
    for (const [serverName, config] of Object.entries(details.mcp)) {
      pluginServers.push(
        mcpServer({ name: serverName, scope: "plugin", enabled, plugin: entry.id }, config),
      );
    }
  }

  const installedIds = new Set(plugins.map((plugin) => plugin.id));
  const available: ClaudeAvailablePlugin[] = [];
  for (const entry of Array.isArray(availableRaw) ? availableRaw : []) {
    if (!isRecord(entry)) continue;
    const id = str(entry.pluginId) ?? str(entry.id);
    if (!id || installedIds.has(id)) continue;
    const version = str(entry.version);
    available.push({
      id,
      name: str(entry.name) ?? id.split("@")[0] ?? id,
      marketplace: str(entry.marketplaceName) ?? id.split("@")[1] ?? "",
      description: str(entry.description) ?? "",
      ...(version ? { version } : {}),
    });
  }

  const marketplaceJson =
    marketplaceOutput._tag === "Success" ? parseJson(marketplaceOutput.success.stdout) : undefined;
  const marketplaceEntries = Array.isArray(marketplaceJson)
    ? marketplaceJson
    : isRecord(marketplaceJson)
      ? Object.entries(marketplaceJson).map(([name, value]) => ({
          name,
          ...(isRecord(value) ? value : {}),
        }))
      : [];
  const marketplaces: ClaudeMarketplace[] = marketplaceEntries.flatMap((entry) =>
    isRecord(entry) && typeof entry.name === "string"
      ? [{ name: entry.name, source: marketplaceSource(entry.source) }]
      : [],
  );

  const servers: ClaudeMcpServer[] = [];
  const state = yield* readJson(claudeStatePath(cli));
  if (isRecord(state)) {
    for (const [name, config] of Object.entries(
      isRecord(state.mcpServers) ? state.mcpServers : {},
    )) {
      if (isRecord(config))
        servers.push(mcpServer({ name, scope: "user", enabled: true, config }, config));
    }
    for (const [projectPath, project] of Object.entries(
      isRecord(state.projects) ? state.projects : {},
    )) {
      if (!isRecord(project) || !isRecord(project.mcpServers)) continue;
      for (const [name, config] of Object.entries(project.mcpServers)) {
        if (isRecord(config)) {
          servers.push(
            mcpServer({ name, scope: "local", enabled: true, config, projectPath }, config),
          );
        }
      }
    }
  }
  const desktop = yield* readJson(desktopConfigPath(cli));
  if (isRecord(desktop) && isRecord(desktop.mcpServers)) {
    for (const [name, config] of Object.entries(desktop.mcpServers)) {
      if (isRecord(config))
        servers.push(mcpServer({ name, scope: "desktop", enabled: true, config }, config));
    }
  }
  for (const parked of yield* readParked()) {
    if (servers.some((server) => sameServer(server, parked))) continue;
    servers.push(
      mcpServer(
        {
          name: parked.name,
          scope: parked.scope,
          enabled: false,
          config: parked.config,
          ...(parked.projectPath ? { projectPath: parked.projectPath } : {}),
        },
        parked.config,
      ),
    );
  }

  return {
    cli: {
      available: cliError === undefined,
      ...(version ? { version } : {}),
      ...(cliError ? { error: cliError } : {}),
    },
    plugins: plugins.toSorted((a, b) => a.name.localeCompare(b.name)),
    available: available.toSorted((a, b) => a.name.localeCompare(b.name)),
    marketplaces,
    servers: [...servers, ...pluginServers],
    extensions: yield* readDesktopExtensions(cli),
    desktopConfigPath: desktopConfigPath(cli),
    fingerprint,
  } satisfies VznPluginsListResult;
});

const STATUS_LINE = /^(.+?): (.*) - ([✓✔×✗✘!⚠⏸])\s*(.*)$/u;

/** Reads `claude mcp list`, which connects to every server, so it takes a few seconds. */
export function parseMcpList(output: string): VznMcpStatusResult["statuses"] {
  return stripAnsi(output)
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = STATUS_LINE.exec(line.trim());
      if (!match) return [];
      const [, name = "", , symbol = "", detail = ""] = match;
      const state =
        symbol === "✓" || symbol === "✔"
          ? "connected"
          : symbol === "⏸"
            ? "pending"
            : /auth/i.test(detail)
              ? "needsAuth"
              : "failed";
      return [{ name: name.trim(), state, detail: detail.trim() }];
    });
}

export const mcpStatus = Effect.fn("ClaudePluginManager.mcpStatus")(function* (cli: ClaudeCli) {
  const output = yield* runCli(cli, ["mcp", "list"], { timeoutMs: 90_000 });
  return {
    statuses: parseMcpList(`${output.stdout}\n${output.stderr}`),
    checkedAt: DateTime.formatIso(yield* DateTime.now),
  } satisfies VznMcpStatusResult;
});

export const pluginOptions = Effect.fn("ClaudePluginManager.options")(function* (
  cli: ClaudeCli,
  pluginId: string,
) {
  if (!PLUGIN_ID.test(pluginId)) return yield* fail("That isn't a plugin id.");
  const output = yield* runChange(cli, ["plugin", "configure", pluginId, "--json"]);
  const parsed = parseJson(output.slice(output.indexOf("{")));
  if (!isRecord(parsed)) return yield* fail("Claude Code didn't return this plugin's options.");
  return {
    schema: isRecord(parsed.schema) ? parsed.schema : {},
    values: isRecord(parsed.inputs) ? parsed.inputs : {},
  } satisfies VznPluginOptionsResult;
});

/** The stored JSON of an editable server, wherever it lives now. */
const readServerConfig = Effect.fnUntraced(function* (
  cli: ClaudeCli,
  target: { scope: EditableScope; name: string; projectPath?: string | undefined },
) {
  if (target.scope === "desktop") {
    const desktop = yield* readJson(desktopConfigPath(cli));
    const config =
      isRecord(desktop) && isRecord(desktop.mcpServers)
        ? desktop.mcpServers[target.name]
        : undefined;
    return isRecord(config) ? config : undefined;
  }
  const state = yield* readJson(claudeStatePath(cli));
  if (!isRecord(state)) return undefined;
  const holder =
    target.scope === "user"
      ? state
      : isRecord(state.projects) && target.projectPath
        ? state.projects[target.projectPath]
        : undefined;
  const config =
    isRecord(holder) && isRecord(holder.mcpServers) ? holder.mcpServers[target.name] : undefined;
  return isRecord(config) ? config : undefined;
});

const writeDesktopServer = Effect.fnUntraced(function* (
  cli: ClaudeCli,
  name: string,
  config: Record<string, unknown> | null,
) {
  const path = desktopConfigPath(cli);
  const current = yield* readJson(path);
  const document = isRecord(current) ? current : {};
  const servers = { ...(isRecord(document.mcpServers) ? document.mcpServers : {}) };
  if (config === null) delete servers[name];
  else servers[name] = config;
  yield* writeJson(path, { ...document, mcpServers: servers });
});

const addServer = Effect.fnUntraced(function* (
  cli: ClaudeCli,
  target: { scope: EditableScope; name: string; projectPath?: string | undefined },
  config: Record<string, unknown>,
) {
  if (target.scope === "desktop") return yield* writeDesktopServer(cli, target.name, config);
  yield* runChange(cli, ["mcp", "add-json", "-s", target.scope, target.name, "-"], {
    stdin: encodeJson(config),
    ...(target.projectPath ? { cwd: target.projectPath } : {}),
  });
});

const removeServer = Effect.fnUntraced(function* (
  cli: ClaudeCli,
  target: { scope: EditableScope; name: string; projectPath?: string | undefined },
) {
  if (target.scope === "desktop") return yield* writeDesktopServer(cli, target.name, null);
  if ((yield* readServerConfig(cli, target)) === undefined) return;
  yield* runChange(
    cli,
    ["mcp", "remove", "-s", target.scope, target.name],
    target.projectPath ? { cwd: target.projectPath } : {},
  );
});

const setParked = Effect.fnUntraced(function* (
  target: { scope: EditableScope; name: string; projectPath?: string | undefined },
  config: Record<string, unknown> | null,
) {
  const others = (yield* readParked()).filter((entry) => !sameServer(entry, target));
  const next =
    config === null
      ? others
      : [
          ...others,
          {
            scope: target.scope,
            name: target.name,
            ...(target.projectPath ? { projectPath: target.projectPath } : {}),
            config,
          },
        ];
  yield* writeJson(yield* parkedPath, { servers: next });
});

const validMcpTarget = (target: {
  name: string;
  projectPath?: string | undefined;
  scope: string;
}) => MCP_NAME.test(target.name) && (target.scope !== "local" || Boolean(target.projectPath));

export const runPluginAction = Effect.fn("ClaudePluginManager.run")(function* (
  cli: ClaudeCli,
  action: VznPluginsAction,
) {
  const restartNote = "Restart running chats to pick it up.";
  switch (action._tag) {
    case "pluginEnable":
    case "pluginInstall":
    case "pluginUninstall":
    case "pluginUpdate": {
      if (!PLUGIN_ID.test(action.pluginId)) return yield* fail("That isn't a plugin id.");
      const verb =
        action._tag === "pluginEnable"
          ? action.enabled
            ? "enable"
            : "disable"
          : action._tag === "pluginInstall"
            ? "install"
            : action._tag === "pluginUninstall"
              ? "uninstall"
              : "update";
      const text = yield* runChange(cli, ["plugin", verb, action.pluginId], { timeoutMs: 180_000 });
      return { message: text.split("\n").at(-1) || restartNote };
    }
    case "pluginConfigure": {
      if (!PLUGIN_ID.test(action.pluginId)) return yield* fail("That isn't a plugin id.");
      yield* runChange(cli, ["plugin", "configure", action.pluginId, "--values-stdin"], {
        stdin: encodeJson(action.values),
      });
      return { message: `Saved. ${restartNote}` };
    }
    case "marketplaceAdd": {
      const source = action.source.trim();
      if (!MARKETPLACE_SOURCE.test(source))
        return yield* fail("Use owner/repo, a git URL or a path.");
      yield* runChange(cli, ["plugin", "marketplace", "add", source], { timeoutMs: 180_000 });
      return { message: "Marketplace added." };
    }
    case "marketplaceRemove": {
      if (!PLUGIN_ID.test(action.name)) return yield* fail("That isn't a marketplace name.");
      yield* runChange(cli, ["plugin", "marketplace", "remove", action.name]);
      return { message: "Marketplace removed." };
    }
    case "marketplaceUpdate": {
      if (action.name !== undefined && !PLUGIN_ID.test(action.name)) {
        return yield* fail("That isn't a marketplace name.");
      }
      yield* runChange(
        cli,
        ["plugin", "marketplace", "update", ...(action.name ? [action.name] : [])],
        { timeoutMs: 180_000 },
      );
      return { message: "Marketplaces updated." };
    }
    case "mcpSave": {
      if (!validMcpTarget(action)) {
        return yield* fail("Names use letters, digits, dots, dashes and underscores.");
      }
      if (!describeMcpConfig(action.config).target) {
        return yield* fail("A server needs a command or a url.");
      }
      const previous = { ...action, name: action.previousName ?? action.name };
      const parked = (yield* readParked()).find((entry) => sameServer(entry, previous));
      if (parked) {
        yield* setParked(previous, null);
        yield* setParked(action, action.config);
        return { message: "Saved. It stays off until you turn it on." };
      }
      yield* removeServer(cli, previous);
      if (previous.name !== action.name) yield* removeServer(cli, action);
      yield* addServer(cli, action, action.config);
      return {
        message:
          action.scope === "desktop"
            ? "Saved. Restart the Claude app to pick it up."
            : `Saved. ${restartNote}`,
      };
    }
    case "mcpRemove": {
      if (!validMcpTarget(action)) return yield* fail("That isn't a server name.");
      yield* setParked(action, null);
      yield* removeServer(cli, action);
      return { message: "Removed." };
    }
    case "mcpEnable": {
      if (!validMcpTarget(action)) return yield* fail("That isn't a server name.");
      if (action.enabled) {
        const parked = (yield* readParked()).find((entry) => sameServer(entry, action));
        if (!parked) return { message: "It's already on." };
        yield* addServer(cli, action, parked.config);
        yield* setParked(action, null);
        return { message: `Turned on. ${restartNote}` };
      }
      const config = yield* readServerConfig(cli, action);
      if (!config) return { message: "It's already off." };
      // Saved first, so a failed removal never loses the server.
      yield* setParked(action, config);
      yield* removeServer(cli, action);
      return { message: `Turned off. ${restartNote}` };
    }
    case "extensionUpdate": {
      if (!/^[\w.@-]{1,200}$/.test(action.id)) return yield* fail("That isn't an extension id.");
      const path = NodePath.join(extensionSettingsDirectory(cli), `${action.id}.json`);
      const current = yield* readJson(path);
      const document = isRecord(current) ? current : {};
      yield* writeJson(path, {
        ...document,
        ...(action.enabled !== undefined ? { isEnabled: action.enabled } : {}),
        ...(action.values !== undefined
          ? {
              userConfig: {
                ...(isRecord(document.userConfig) ? document.userConfig : {}),
                ...action.values,
              },
            }
          : {}),
      });
      return { message: "Saved. Restart the Claude app to pick it up." };
    }
  }
});

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const defaultClaudeSettings = Schema.decodeSync(ClaudeSettings);

/** The `claude` VZN chats run: the default Claude instance's binary, home and environment. */
export const resolveClaudeCli = Effect.fn("ClaudePluginManager.resolveCli")(function* (
  settings: ServerSettings,
  hostEnvironment: NodeJS.ProcessEnv,
) {
  const instances = Object.entries(settings.providerInstances).filter(
    ([, instance]) => instance.driver === "claudeAgent",
  );
  const instance =
    instances.find(([id]) => id === "claudeAgent")?.[1] ?? instances[0]?.[1] ?? undefined;
  const config = decodeClaudeSettings(instance?.config ?? {}).pipe(
    Option.getOrElse(() => defaultClaudeSettings({})),
  );
  const base = yield* mergeClaudeProcessEnvironment(config, instance?.environment, hostEnvironment);
  const env = yield* makeClaudeEnvironment(config, base);
  const platform = yield* HostProcess.Platform;
  return {
    command: config.binaryPath.trim() || "claude",
    env,
    home: yield* resolveClaudeHomePath(config, env),
    platform,
    desktopDirectory: claudeDesktopDirectory(platform, env),
  } satisfies ClaudeCli;
});
