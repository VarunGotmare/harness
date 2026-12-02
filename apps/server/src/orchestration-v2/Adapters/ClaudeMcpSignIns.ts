import type { McpServerStatus } from "@anthropic-ai/claude-agent-sdk";

type Status = Pick<McpServerStatus, "name" | "status" | "config">;

/**
 * A remote server's address in one spelling, for comparing only: it can hold secrets, so never log
 * or show it. Undefined when Claude reports none, or one that isn't the real address.
 */
export function mcpServerAddress(status: Status): string | undefined {
  const config = status.config;
  if (config === undefined || !("url" in config) || typeof config.url !== "string")
    return undefined;
  // An unfilled variable or a masked part would make different addresses look alike.
  if (/\$\{|\$%7B|\*\*\*|redacted/i.test(config.url)) return undefined;
  if (!URL.canParse(config.url)) return undefined;
  // Parsing lowercases the host and drops the scheme's default port.
  const url = new URL(config.url);
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.href;
}

/** Whether another server at the same address is connected, or may still turn out to be. */
export function mcpSignInTwin(
  status: Status,
  statuses: ReadonlyArray<Status>,
): "connected" | "pending" | "none" {
  const address = mcpServerAddress(status);
  if (address === undefined) return "none";
  let pending = false;
  for (const other of statuses) {
    if (other === status || other.name === status.name) continue;
    if (mcpServerAddress(other) === address) {
      if (other.status === "connected") return "connected";
      pending ||= other.status === "pending";
    } else if (other.status === "pending" && other.config === undefined) {
      pending = true;
    }
  }
  return pending ? "pending" : "none";
}

const PLUGIN_SERVER = /^plugin:([^:]+):(.+)$/;

/** `plugin:hostinger:hostinger` reads "Hostinger (plugin)"; other names are the user's own. */
export function mcpServerLabel(name: string): string {
  const match = PLUGIN_SERVER.exec(name);
  if (match === null) return name;
  const [, plugin, server] = match as unknown as [string, string, string];
  const words = server.replace(/[-_]+/g, " ").trim() || server;
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return plugin === server ? `${title} (plugin)` : `${title} (${plugin} plugin)`;
}

export function mcpSignInMessage(name: string): string {
  const label = mcpServerLabel(name);
  return PLUGIN_SERVER.test(name)
    ? `${label} needs a sign-in. Until then, Claude can't use the tools from the plugin's copy of this server.`
    : `${label} needs a sign-in. Until then, Claude can't use this server's tools.`;
}
