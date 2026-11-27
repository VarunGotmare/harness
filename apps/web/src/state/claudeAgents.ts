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

export const claudeProjectNotesSave = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:claude-agents:project-notes-save",
  tag: WS_METHODS.claudeAgentsProjectNotesSet,
});

/** Mods (user-built panels, themes, visualizers) in the host's `~/.claude/vzn/mods`. */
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
