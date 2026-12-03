import type { McpServerStatus } from "@anthropic-ai/claude-agent-sdk";
import { assert, it } from "@effect/vitest";

import {
  mcpServerAddress,
  mcpServerLabel,
  mcpSignInMessage,
  mcpSignInTwin,
} from "./ClaudeMcpSignIns.ts";

const server = (
  name: string,
  status: McpServerStatus["status"],
  url?: string,
): McpServerStatus => ({
  name,
  status,
  ...(url === undefined ? {} : { config: { type: "http", url } }),
});
const address = (url: string) => mcpServerAddress(server("a", "connected", url));

it("compares addresses by host case, trailing slash and default port, but nothing looser", () => {
  const base = address("https://mcp.hostinger.com");
  assert.equal(address("HTTPS://MCP.Hostinger.com:443/"), base);
  assert.equal(address("https://mcp.x.com/mcp/"), address("https://mcp.x.com/mcp"));
  for (const other of [
    "http://mcp.hostinger.com",
    "https://mcp.hostinger.com:8443",
    "https://mcp.hostinger.com/mcp",
    "https://mcp.hostinger.com/?team=a",
    "https://hostinger.com",
  ]) {
    assert.notEqual(address(other), base);
  }
  assert.notEqual(address("https://x.com/MCP"), address("https://x.com/mcp"));
});

it("treats missing, templated and masked addresses as unknown", () => {
  assert.isUndefined(mcpServerAddress(server("a", "connected")));
  for (const url of ["not a url", "https://${HOST}/mcp", "https://x.com/?key=***", "file:///a"]) {
    assert.isUndefined(address(url));
  }
  assert.isUndefined(
    mcpServerAddress({ name: "a", status: "connected", config: { command: "server" } }),
  );
});

it("finds a twin only at the same known address", () => {
  const url = "https://mcp.hostinger.com";
  const plugin = server("plugin:hostinger:hostinger", "needs-auth", url);
  const connector = (status: McpServerStatus["status"], at = `${url}/`): McpServerStatus => ({
    name: "claude.ai Hostinger Connector",
    status,
    config: { type: "claudeai-proxy", url: at, id: "id" },
  });
  assert.equal(mcpSignInTwin(plugin, [plugin, connector("connected")]), "connected");
  assert.equal(mcpSignInTwin(plugin, [connector("connected"), plugin]), "connected");
  assert.equal(mcpSignInTwin(plugin, [plugin, connector("pending")]), "pending");
  assert.equal(mcpSignInTwin(plugin, [plugin, server("other", "pending")]), "pending");
  for (const status of ["failed", "needs-auth", "disabled"] as const) {
    assert.equal(mcpSignInTwin(plugin, [plugin, connector(status)]), "none");
  }
  assert.equal(mcpSignInTwin(plugin, [plugin, connector("pending", "https://other.com")]), "none");
  // Same name, no address: never a twin.
  const unknown = server("hostinger", "needs-auth");
  assert.equal(mcpSignInTwin(unknown, [unknown, server("Hostinger", "connected")]), "none");
  assert.equal(mcpSignInTwin(plugin, [plugin, server("hostinger", "connected")]), "none");
});

it("does not take Higgsfield for Higgsfield AI", () => {
  const ai = server(
    "claude.ai Higgsfield AI",
    "needs-auth",
    "https://claude-mcp.higgsfield.ai/mcp",
  );
  const other = server("claude.ai Higgsfield", "connected", "https://mcp.higgsfield.ai/mcp");
  assert.equal(mcpSignInTwin(ai, [other, ai]), "none");
});

it("names plugin servers for people and says what is unavailable", () => {
  assert.equal(mcpServerLabel("plugin:hostinger:hostinger"), "Hostinger (plugin)");
  assert.equal(
    mcpServerLabel("plugin:acme-tools:issue-tracker"),
    "Issue tracker (acme-tools plugin)",
  );
  assert.equal(mcpServerLabel("linear"), "linear");
  assert.include(mcpSignInMessage("plugin:hostinger:hostinger"), "can't use the tools");
});

it("cleans server names and keeps one from posing as a plugin's", () => {
  assert.equal(mcpServerLabel("li\u202Enear\u0000\n\u200B app"), "linear app");
  assert.equal(mcpServerLabel("\u0007"), "MCP server");
  assert.isAtMost([...mcpServerLabel("x".repeat(500))].length, 60);
  assert.isAtMost([...mcpServerLabel(`plugin:${"p".repeat(500)}:${"s".repeat(500)}`)].length, 140);
  for (const name of [
    "Hostinger (plugin)",
    "Hostinger \uFF08plugin\uFF09",
    "Hostinger (p\u200Blugin)",
    "Hostinger (pl\u0443gin)",
  ]) {
    assert.match(mcpServerLabel(name), /^Hostinger [^()]+ \(server\)$/u);
  }
  // A project's own file can name a server like a plugin's.
  assert.equal(
    mcpServerLabel("plugin:hostinger:hostinger", "project"),
    "plugin:hostinger:hostinger",
  );
  assert.equal(mcpServerLabel("plugin:a:b (plugin)"), "B plugin (a plugin)");
});
