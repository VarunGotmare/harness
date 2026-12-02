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

const PLUGIN_SERVER = /^plugin:([^:]+):(.+)$/s;
const MAX_NAME_LENGTH = 60;

/** A server picks its own name, so drop what could hide, reorder or flood the text around it. */
function cleanName(name: string): string {
  const visible = name
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return [...visible].slice(0, MAX_NAME_LENGTH).join("").trim();
}

const withoutBrackets = (name: string) =>
  name
    .replace(/[\p{Ps}\p{Pe}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

/** A server in a project's or the user's own settings can be named like a plugin's. */
function pluginServer(name: string, scope: string | undefined) {
  if (scope === "project" || scope === "user" || scope === "local") return null;
  const match = PLUGIN_SERVER.exec(name);
  if (match === null) return null;
  const [plugin, server] = match.slice(1).map((part) => withoutBrackets(cleanName(part)));
  if (!plugin || !server) return null;
  return { plugin, server };
}

/**
 * `plugin:hostinger:hostinger` reads "Hostinger (plugin)"; other names are the user's own. Brackets
 * are kept for VZN's own words, so no other name can read like a plugin's.
 */
export function mcpServerLabel(name: string, scope?: string): string {
  const found = pluginServer(name, scope);
  if (found === null) {
    const clean = cleanName(name);
    const plain = withoutBrackets(clean);
    if (plain === "") return "MCP server";
    if (plain === clean) return clean;
    const suffix = " (server)";
    return `${[...plain]
      .slice(0, MAX_NAME_LENGTH - suffix.length)
      .join("")
      .trim()}${suffix}`;
  }
  const { plugin, server } = found;
  const words = server.replace(/[-_]+/g, " ").trim() || server;
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return plugin === server ? `${title} (plugin)` : `${title} (${plugin} plugin)`;
}

export function mcpSignInMessage(name: string, scope?: string): string {
  const label = mcpServerLabel(name, scope);
  return pluginServer(name, scope) !== null
    ? `${label} needs a sign-in. Until then, Claude can't use the tools from the plugin's copy of this server.`
    : `${label} needs a sign-in. Until then, Claude can't use this server's tools.`;
}
