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
