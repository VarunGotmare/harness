import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

/** Claude Code subagents in the host's `~/.claude/agents`. */
export const claudeAgentsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:claude-agents:list",
  tag: WS_METHODS.claudeAgentsList,
  staleTimeMs: 15_000,
  idleTtlMs: 10 * 60_000,
});

export const claudeAgentsSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:claude-agents:save",
  tag: WS_METHODS.claudeAgentsSave,
});

export const claudeAgentsRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:claude-agents:remove",
  tag: WS_METHODS.claudeAgentsRemove,
});

/** A project's instructions and memory, kept beside the agents in the Claude home. */
export const claudeProjectNotes = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:claude-agents:project-notes",
  tag: WS_METHODS.claudeAgentsProjectNotesGet,
  staleTimeMs: 0,
  idleTtlMs: 10 * 60_000,
});

/** The rules VZN adds to a project's threads and the instruction files they load. */
export const claudeProjectInstructions = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:claude-agents:project-instructions",
    tag: WS_METHODS.claudeAgentsProjectInstructions,
    staleTimeMs: 0,
    idleTtlMs: 10 * 60_000,
  },
);

export const claudeProjectNotesSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:claude-agents:project-notes-save",
  tag: WS_METHODS.claudeAgentsProjectNotesSet,
});

/** Appends one line to a project's memory.md, or replaces it, leaving instructions alone. */
export const claudeProjectMemoryUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:claude-agents:project-memory-update",
  tag: WS_METHODS.claudeAgentsProjectMemoryUpdate,
});

/** Mods (user-built panels, themes, visualizers) in the host's `~/.vzn/mods`. */
export const vznModsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-mods:list",
  tag: WS_METHODS.vznModsList,
  staleTimeMs: 5_000,
  idleTtlMs: 10 * 60_000,
});

export const vznModsUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-mods:update",
  tag: WS_METHODS.vznModsUpdate,
});

export const vznModsRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-mods:remove",
  tag: WS_METHODS.vznModsRemove,
});

export const vznModPage = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-mods:read",
  tag: WS_METHODS.vznModsRead,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

/** Claude Code plugins, MCP servers and Claude app connectors on the host. */
export const vznPluginsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-plugins:list",
  tag: WS_METHODS.vznPluginsList,
  staleTimeMs: 60_000,
  idleTtlMs: 10 * 60_000,
});

export const vznPluginsFingerprint = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-plugins:fingerprint",
  tag: WS_METHODS.vznPluginsFingerprint,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const vznMcpStatus = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-plugins:mcp-status",
  tag: WS_METHODS.vznPluginsMcpStatus,
  staleTimeMs: 5 * 60_000,
  idleTtlMs: 10 * 60_000,
});

export const vznPluginOptions = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-plugins:options",
  tag: WS_METHODS.vznPluginsOptions,
});

export const vznPluginsRun = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-plugins:run",
  tag: WS_METHODS.vznPluginsRun,
});

/** First-run Claude Code install and sign-in on the host. */
export const vznClaudeSetup = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-claude-setup",
  tag: WS_METHODS.vznClaudeSetup,
});

/** Phones that get Web Push from this host when a thread needs the user or finishes. */
export const vznPushStatus = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-push:status",
  tag: WS_METHODS.vznPushStatus,
  staleTimeMs: 0,
  idleTtlMs: 10 * 60_000,
});

export const vznPushSubscribe = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-push:subscribe",
  tag: WS_METHODS.vznPushSubscribe,
});

export const vznPushUnsubscribe = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-push:unsubscribe",
  tag: WS_METHODS.vznPushUnsubscribe,
});

export const vznPushTest = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-push:test",
  tag: WS_METHODS.vznPushTest,
});

/** Artifacts agents made for a project, kept by VZN in the host's `~/.vzn/artifacts`. */
export const vznArtifactsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:list",
  tag: WS_METHODS.vznArtifactsList,
  staleTimeMs: 0,
  idleTtlMs: 10 * 60_000,
});

/** Report files agents wrote in a Space's folder. */
export const vznReportsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:reports",
  tag: WS_METHODS.vznReportsList,
  staleTimeMs: 0,
  idleTtlMs: 10 * 60_000,
});

export const vznArtifactRead = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:read",
  tag: WS_METHODS.vznArtifactsRead,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

export const vznArtifactsSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:save",
  tag: WS_METHODS.vznArtifactsSave,
});

export const vznArtifactsRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:remove",
  tag: WS_METHODS.vznArtifactsRemove,
});

/** `window.claude.complete` from an artifact page, on the host's Claude sign-in. */
export const vznArtifactsComplete = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:vzn-artifacts:complete",
  tag: WS_METHODS.vznArtifactsComplete,
});
