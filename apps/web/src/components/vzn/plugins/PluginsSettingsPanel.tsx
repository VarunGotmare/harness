import type {
  ClaudeDesktopExtension,
  ClaudeInstalledPlugin,
  ClaudeMcpServer,
  VznPluginsAction,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpCircleIcon,
  CopyIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { RefreshIcon } from "../../ui/refresh-icon";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Spinner } from "../../ui/spinner";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { OptionsDialog, ServerDialog } from "./PluginDialogs";
import { claudeAiConnectors, folderName, statusName, type ServerState } from "./pluginsModel";
import { usePlugins } from "./usePlugins";

type Tab = "plugins" | "connectors" | "marketplaces";
type EditableScope = "user" | "local" | "desktop";

const STATE_DOT: Record<ServerState, string> = {
  connected: "bg-success",
  failed: "bg-destructive",
  needsAuth: "bg-warning",
  pending: "bg-muted-foreground",
  unknown: "bg-muted-foreground/40",
};

function StatusDot({ state, detail }: { readonly state: ServerState; readonly detail: string }) {
  return (
    <span
      role="img"
      aria-label={detail}
      className={cn("inline-block size-2 shrink-0 rounded-full", STATE_DOT[state])}
    />
  );
}

function Chips({ items }: { readonly items: ReadonlyArray<string | null> }) {
  const shown = items.filter((item): item is string => item !== null);
  if (shown.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1">
      {shown.map((item) => (
        <Badge key={item} variant="outline" size="sm">
          {item}
        </Badge>
      ))}
    </span>
  );
}

function Empty({ children }: { readonly children: React.ReactNode }) {
  return <div className="px-4 py-3 text-muted-foreground text-sm">{children}</div>;
}

/**
 * Settings > Plugins: the Claude Code plugins, MCP servers and Claude app connectors installed on
 * this computer. Every change goes through the `claude` CLI or the Claude app's own files, so
 * Claude Code, the Claude app and VZN chats all see the same setup.
 */
export function PluginsSettingsPanel() {
  const gt = useGT();
  const plugins = usePlugins();
  const { data } = plugins;
  const [tab, setTab] = useState<Tab>("plugins");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [options, setOptions] = useState<{
    title: string;
    schema: Record<string, unknown>;
    values: Record<string, unknown>;
    save: (values: Record<string, unknown>) => Promise<boolean>;
  } | null>(null);
  const [editing, setEditing] = useState<{
    server: ClaudeMcpServer | null;
    scope: EditableScope;
    projectPath?: string;
  } | null>(null);
  const [marketplaceSource, setMarketplaceSource] = useState("");

  const act = async (key: string, action: VznPluginsAction, quiet = false) => {
    setBusy(key);
    try {
      const message = await plugins.act(action);
      if (!quiet) toastManager.add({ type: "success", title: message });
      return true;
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Claude Code couldn't do that"),
        description: error instanceof Error ? error.message : String(error),
      });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (message: string) =>
    (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);

  const statusOf = (server: ClaudeMcpServer) =>
    plugins.status?.statuses.find((entry) => entry.name === statusName(server));

  const openPluginOptions = async (plugin: ClaudeInstalledPlugin) => {
    setBusy(plugin.id);
    try {
      const current = await plugins.options(plugin.id);
      setOptions({
        title: gt("{name} settings", { name: plugin.name }),
        schema: current.schema,
        values: current.values,
        save: (values) =>
          act(plugin.id, {
            _tag: "pluginConfigure",
            pluginId: plugin.id,
            values: Object.fromEntries(
              Object.entries(values).map(([key, value]) => [
                key,
                value === undefined ? "" : String(value),
              ]),
            ),
          }),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Couldn't read the plugin's settings"),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(null);
    }
  };

  const openExtensionOptions = (extension: ClaudeDesktopExtension) =>
    setOptions({
      title: gt("{name} settings", { name: extension.name }),
      schema: extension.options,
      values: extension.values,
      save: (values) => act(extension.id, { _tag: "extensionUpdate", id: extension.id, values }),
    });

  const pluginRow = (plugin: ClaudeInstalledPlugin) => (
    <SettingsRow
      key={plugin.id}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {plugin.name}
          <span className="font-normal text-muted-foreground text-xs">
            {[plugin.version !== "unknown" ? plugin.version : null, plugin.marketplace]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      }
      description={
        <>
          {plugin.description || null}
          <Chips
            items={[
              plugin.components.skills
                ? gt("{count} skills", { count: plugin.components.skills })
                : null,
              plugin.components.agents
                ? gt("{count} agents", { count: plugin.components.agents })
                : null,
              plugin.components.commands
                ? gt("{count} commands", { count: plugin.components.commands })
                : null,
              plugin.components.hooks ? gt("Hooks") : null,
              ...plugin.components.mcpServers.map((server) => gt("MCP: {server}", { server })),
            ]}
          />
        </>
      }
      control={
        <div className="flex items-center gap-1.5">
          {busy === plugin.id ? <Spinner className="size-3.5" /> : null}
          {plugin.hasOptions ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("{name} settings", { name: plugin.name })}
              onClick={() => void openPluginOptions(plugin)}
            >
              <SlidersHorizontalIcon />
            </Button>
          ) : null}
          <Switch
            aria-label={gt("Turn {name} on or off", { name: plugin.name })}
            checked={plugin.enabled}
            disabled={busy === plugin.id}
            onCheckedChange={(enabled) =>
              void act(plugin.id, { _tag: "pluginEnable", pluginId: plugin.id, enabled })
            }
          />
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("More for {name}", { name: plugin.name })}
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                onClick={() => void act(plugin.id, { _tag: "pluginUpdate", pluginId: plugin.id })}
              >
                <ArrowUpCircleIcon />
                <T>Update</T>
              </MenuItem>
              {plugin.homepage ? (
                <MenuItem onClick={() => window.open(plugin.homepage, "_blank", "noopener")}>
                  <ExternalLinkIcon />
                  <T>Homepage</T>
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={async () => {
                  if (
                    await confirm(gt("Uninstall {name} from Claude Code?", { name: plugin.name }))
                  ) {
                    void act(plugin.id, { _tag: "pluginUninstall", pluginId: plugin.id });
                  }
                }}
              >
                <Trash2Icon />
                <T>Uninstall</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      }
    />
  );

  const serverRow = (server: ClaudeMcpServer) => {
    const status = statusOf(server);
    const editable =
      server.scope === "user" || server.scope === "local" || server.scope === "desktop";
    const scope = server.scope as EditableScope;
    const target = {
      scope,
      name: server.name,
      ...(server.projectPath ? { projectPath: server.projectPath } : {}),
    };
    return (
      <SettingsRow
        key={server.key}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {status ? <StatusDot state={status.state} detail={status.detail} /> : null}
            {server.name}
            {server.projectPath ? (
              <Badge variant="outline" size="sm">
                {gt("Only in {folder}", { folder: folderName(server.projectPath) })}
              </Badge>
            ) : null}
            {server.plugin ? (
              <Badge variant="outline" size="sm">
                {gt("From {plugin}", { plugin: server.plugin.split("@")[0] ?? server.plugin })}
              </Badge>
            ) : null}
          </span>
        }
        description={
          <span className="block truncate font-mono text-xs">
            {server.transport !== "stdio" ? `${server.transport.toUpperCase()} · ` : ""}
            {server.target}
            {status && status.state !== "connected" ? (
              <span className="block font-sans text-muted-foreground">{status.detail}</span>
            ) : null}
          </span>
        }
        control={
          editable ? (
            <div className="flex items-center gap-1.5">
              {busy === server.key ? <Spinner className="size-3.5" /> : null}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Edit {name}", { name: server.name })}
                onClick={() =>
                  setEditing({
                    server,
                    scope,
                    ...(server.projectPath ? { projectPath: server.projectPath } : {}),
                  })
                }
              >
                <PencilIcon />
              </Button>
              <Switch
                aria-label={gt("Turn {name} on or off", { name: server.name })}
                checked={server.enabled}
                disabled={busy === server.key}
                onCheckedChange={(enabled) =>
                  void act(server.key, { _tag: "mcpEnable", ...target, enabled })
                }
              />
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt("More for {name}", { name: server.name })}
                    />
                  }
                >
                  <MoreHorizontalIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  {server.scope === "desktop" && server.config ? (
                    <MenuItem
                      onClick={() =>
                        void act(server.key, {
                          _tag: "mcpSave",
                          scope: "user",
                          name: server.name,
                          config: server.config ?? {},
                        })
                      }
                    >
                      <CopyIcon />
                      <T>Copy to Claude Code</T>
                    </MenuItem>
                  ) : null}
                  {server.scope !== "desktop" && server.config ? (
                    <MenuItem
                      onClick={() =>
                        void act(server.key, {
                          _tag: "mcpSave",
                          scope: "desktop",
                          name: server.name,
                          config: server.config ?? {},
                        })
                      }
                    >
                      <CopyIcon />
                      <T>Copy to the Claude app</T>
                    </MenuItem>
                  ) : null}
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    onClick={async () => {
                      if (await confirm(gt("Remove the {name} server?", { name: server.name }))) {
                        void act(server.key, { _tag: "mcpRemove", ...target });
                      }
                    }}
                  >
                    <Trash2Icon />
                    <T>Remove</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
          ) : server.plugin ? (
            <span className="text-muted-foreground text-xs">
              {server.enabled ? gt("On with its plugin") : gt("Off with its plugin")}
            </span>
          ) : null
        }
      />
    );
  };

  if (!data) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("Plugins")}>
          <Empty>
            {plugins.error ? (
              plugins.error
            ) : (
              <span className="flex items-center gap-2">
                <Spinner className="size-3.5" />
                <T>Reading your Claude setup…</T>
              </span>
            )}
          </Empty>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  const search = query.trim().toLowerCase();
  const matches = (text: string) => search === "" || text.toLowerCase().includes(search);
  const installed = data.plugins.filter((plugin) =>
    matches(`${plugin.name} ${plugin.description}`),
  );
  const available = data.available
    .filter((plugin) => matches(`${plugin.name} ${plugin.description} ${plugin.marketplace}`))
    .slice(0, search ? 60 : 20);
  const codeServers = data.servers.filter(
    (server) => server.scope === "user" || server.scope === "local",
  );
  const pluginServers = data.servers.filter((server) => server.scope === "plugin");
  const desktopServers = data.servers.filter((server) => server.scope === "desktop");
  const connectors = claudeAiConnectors(plugins.status);
  const statusButton = (
    <Button
      size="xs"
      variant="outline"
      disabled={plugins.statusLoading}
      onClick={plugins.checkStatus}
    >
      {plugins.statusLoading ? <Spinner className="size-3" /> : <RefreshCwIcon />}
      <T>Check connections</T>
    </Button>
  );

  return (
    <SettingsPageContainer>
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-4">
        <ToggleGroup
          aria-label={gt("Plugins and connectors")}
          value={[tab]}
          onValueChange={(value) => {
            const next = value[0] as Tab | undefined;
            if (next) setTab(next);
          }}
          variant="segmented"
        >
          <Toggle value="plugins">{gt("Plugins ({count})", { count: data.plugins.length })}</Toggle>
          <Toggle value="connectors">
            {gt("Connectors ({count})", {
              count: data.servers.length + data.extensions.length + connectors.length,
            })}
          </Toggle>
          <Toggle value="marketplaces">{gt("Marketplaces")}</Toggle>
        </ToggleGroup>
        <span className="flex items-center gap-2 text-muted-foreground text-xs">
          {data.cli.available
            ? gt("Synced with Claude Code {version}", { version: data.cli.version ?? "" })
            : gt("Claude Code isn't reachable")}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("Read again")}
            disabled={plugins.refreshing}
            onClick={plugins.refresh}
          >
            <RefreshIcon refreshing={plugins.refreshing} />
          </Button>
        </span>
      </div>

      {data.cli.error ? (
        <p className="px-4 text-destructive-foreground text-sm">
          {gt("VZN couldn't run claude: {error}", { error: data.cli.error })}
        </p>
      ) : null}

      {tab === "plugins" ? (
        <>
          <div className="px-3 sm:px-4">
            <Input
              aria-label={gt("Search plugins")}
              placeholder={gt("Search installed and marketplace plugins")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <SettingsSection title={gt("Installed")}>
            {installed.length === 0 ? (
              <Empty>
                {search ? <T>No installed plugin matches.</T> : <T>No plugins installed yet.</T>}
              </Empty>
            ) : (
              installed.map(pluginRow)
            )}
          </SettingsSection>
          <SettingsSection title={gt("From your marketplaces")}>
            {available.length === 0 ? (
              <Empty>
                {data.marketplaces.length === 0 && data.available.length === 0 ? (
                  <T>Add a marketplace to browse plugins.</T>
                ) : (
                  <T>Nothing else to install.</T>
                )}
              </Empty>
            ) : (
              available.map((plugin) => (
                <SettingsRow
                  key={plugin.id}
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      {plugin.name}
                      <span className="font-normal text-muted-foreground text-xs">
                        {[plugin.version, plugin.marketplace].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  }
                  description={plugin.description || undefined}
                  control={
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy === plugin.id}
                      onClick={() =>
                        void act(plugin.id, { _tag: "pluginInstall", pluginId: plugin.id })
                      }
                    >
                      {busy === plugin.id ? <Spinner className="size-3" /> : <PlusIcon />}
                      <T>Install</T>
                    </Button>
                  }
                />
              ))
            )}
          </SettingsSection>
        </>
      ) : null}

      {tab === "connectors" ? (
        <>
          <SettingsSection
            title={gt("Claude Code")}
            headerAction={
              <div className="flex items-center gap-2">
                {statusButton}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setEditing({ server: null, scope: "user" })}
                >
                  <PlusIcon />
                  <T>Add server</T>
                </Button>
              </div>
            }
          >
            {codeServers.length === 0 ? (
              <Empty>
                <T>No MCP servers added to Claude Code yet.</T>
              </Empty>
            ) : (
              codeServers.map(serverRow)
            )}
          </SettingsSection>

          <SettingsSection
            title={gt("claude.ai connectors")}
            headerAction={
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  window.open("https://claude.ai/settings/connectors", "_blank", "noopener")
                }
              >
                <ExternalLinkIcon />
                <T>Manage on claude.ai</T>
              </Button>
            }
          >
            {connectors.length === 0 ? (
              <Empty>
                {plugins.statusLoading ? (
                  <T>Checking your connectors…</T>
                ) : (
                  <T>
                    Connectors you add on claude.ai (Gmail, Drive, Notion…) show up here after a
                    connection check.
                  </T>
                )}
              </Empty>
            ) : (
              connectors.map((connector) => (
                <SettingsRow
                  key={connector.name}
                  title={
                    <span className="flex items-center gap-2">
                      <StatusDot state={connector.state} detail={connector.detail} />
                      {connector.name.replace(/^claude\.ai /, "")}
                    </span>
                  }
                  description={connector.detail}
                />
              ))
            )}
          </SettingsSection>

          {pluginServers.length > 0 ? (
            <SettingsSection title={gt("From plugins")}>
              {pluginServers.map(serverRow)}
            </SettingsSection>
          ) : null}

          <SettingsSection
            title={gt("Claude app")}
            headerAction={
              <Button
                size="xs"
                variant="outline"
                onClick={() => setEditing({ server: null, scope: "desktop" })}
              >
                <PlusIcon />
                <T>Add server</T>
              </Button>
            }
          >
            {data.extensions.map((extension) => (
              <SettingsRow
                key={extension.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {extension.name}
                    <span className="font-normal text-muted-foreground text-xs">
                      {[extension.version, gt("extension")].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                }
                description={extension.description || undefined}
                control={
                  <div className="flex items-center gap-1.5">
                    {Object.keys(extension.options).length > 0 ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt("{name} settings", { name: extension.name })}
                        onClick={() => openExtensionOptions(extension)}
                      >
                        <SlidersHorizontalIcon />
                      </Button>
                    ) : null}
                    <Switch
                      aria-label={gt("Turn {name} on or off", { name: extension.name })}
                      checked={extension.enabled}
                      disabled={busy === extension.id}
                      onCheckedChange={(enabled) =>
                        void act(extension.id, {
                          _tag: "extensionUpdate",
                          id: extension.id,
                          enabled,
                        })
                      }
                    />
                  </div>
                }
              />
            ))}
            {desktopServers.map(serverRow)}
            {data.extensions.length === 0 && desktopServers.length === 0 ? (
              <Empty>
                <T>No extensions or local MCP servers in the Claude app on this computer.</T>
              </Empty>
            ) : null}
          </SettingsSection>
          <p className="px-4 text-muted-foreground text-xs">
            {gt(
              "Turning a server off keeps its settings in VZN and takes it out of Claude, so it's off in Claude Code, the Claude app and VZN chats alike. The Claude app reads {path} when it starts.",
              { path: data.desktopConfigPath },
            )}
          </p>
        </>
      ) : null}

      {tab === "marketplaces" ? (
        <SettingsSection
          title={gt("Marketplaces")}
          headerAction={
            <Button
              size="xs"
              variant="outline"
              disabled={busy === "marketplaces"}
              onClick={() => void act("marketplaces", { _tag: "marketplaceUpdate" })}
            >
              <RefreshCwIcon />
              <T>Update all</T>
            </Button>
          }
        >
          {data.marketplaces.map((marketplace) => (
            <SettingsRow
              key={marketplace.name}
              title={marketplace.name}
              description={<span className="font-mono text-xs">{marketplace.source}</span>}
              control={
                <div className="flex items-center gap-1.5">
                  {busy === marketplace.name ? <Spinner className="size-3.5" /> : null}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Update {name}", { name: marketplace.name })}
                    onClick={() =>
                      void act(marketplace.name, {
                        _tag: "marketplaceUpdate",
                        name: marketplace.name,
                      })
                    }
                  >
                    <RefreshCwIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Remove {name}", { name: marketplace.name })}
                    onClick={async () => {
                      if (
                        await confirm(
                          gt("Remove the {name} marketplace?", { name: marketplace.name }),
                        )
                      ) {
                        void act(marketplace.name, {
                          _tag: "marketplaceRemove",
                          name: marketplace.name,
                        });
                      }
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              }
            />
          ))}
          <SettingsRow
            title={gt("Add a marketplace")}
            description={gt("A GitHub owner/repo, a git URL or a folder.")}
            control={
              <form
                className="flex items-center gap-1.5"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (
                    await act("add-marketplace", {
                      _tag: "marketplaceAdd",
                      source: marketplaceSource,
                    })
                  ) {
                    setMarketplaceSource("");
                  }
                }}
              >
                <Input
                  aria-label={gt("Marketplace source")}
                  placeholder="anthropics/claude-plugins-official"
                  value={marketplaceSource}
                  onChange={(event) => setMarketplaceSource(event.target.value)}
                  className="w-64"
                />
                <Button
                  size="xs"
                  type="submit"
                  disabled={!marketplaceSource.trim() || busy === "add-marketplace"}
                >
                  <T>Add</T>
                </Button>
              </form>
            }
          />
        </SettingsSection>
      ) : null}

      {options ? (
        <OptionsDialog
          title={options.title}
          description={gt(
            "Saved where Claude keeps them, so Claude Code and the Claude app use them too.",
          )}
          schema={options.schema}
          values={options.values}
          onSave={options.save}
          onClose={() => setOptions(null)}
        />
      ) : null}
      {editing ? (
        <ServerDialog
          server={editing.server}
          where={
            editing.scope === "desktop"
              ? gt("In the Claude app. Restart it to pick up the change.")
              : editing.scope === "local" && editing.projectPath
                ? gt("In Claude Code, only for {folder}.", { folder: editing.projectPath })
                : gt("In Claude Code, for every project. VZN chats load it too.")
          }
          onSave={(name, config) =>
            act(editing.server?.key ?? `new-${editing.scope}`, {
              _tag: "mcpSave",
              scope: editing.scope,
              name,
              ...(editing.server && editing.server.name !== name
                ? { previousName: editing.server.name }
                : {}),
              ...(editing.projectPath ? { projectPath: editing.projectPath } : {}),
              config,
            })
          }
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsPageContainer>
  );
}
