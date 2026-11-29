import { describe, expect, it } from "vite-plus/test";

import { describeMcpConfig, parseMcpList } from "./ClaudePluginManager.ts";

describe("parseMcpList", () => {
  it("reads each server's health from claude mcp list", () => {
    const output = [
      "Checking MCP server health…",
      "",
      "plugin:hostinger:hostinger: https://mcp.hostinger.com (HTTP) - × Failed to connect — 403",
      "github: npx -y @modelcontextprotocol/server-github - ✓ Connected",
      "claude.ai Gmail: https://gmail.mcp.claude.com/mcp - ! Needs authentication",
      "repo-tools: node tools.js - ⏸ Pending approval",
    ].join("\n");
    expect(parseMcpList(output)).toEqual([
      { name: "plugin:hostinger:hostinger", state: "failed", detail: "Failed to connect — 403" },
      { name: "github", state: "connected", detail: "Connected" },
      { name: "claude.ai Gmail", state: "needsAuth", detail: "Needs authentication" },
      { name: "repo-tools", state: "pending", detail: "Pending approval" },
    ]);
  });
});

describe("describeMcpConfig", () => {
  it("shows a stdio server's command line and a remote server's url", () => {
    expect(describeMcpConfig({ command: "npx", args: ["-y", "pkg"] })).toEqual({
      transport: "stdio",
      target: "npx -y pkg",
    });
    expect(describeMcpConfig({ type: "sse", url: "https://x.dev/sse" })).toEqual({
      transport: "sse",
      target: "https://x.dev/sse",
    });
  });
});
