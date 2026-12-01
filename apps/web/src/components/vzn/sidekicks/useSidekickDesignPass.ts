import type { ClaudeAgentDefinition } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect } from "react";

import { usePreparedConnection } from "../../../state/session";
import { useWorkEnvironmentId } from "../../../state/workEnvironment";
import type { VznAgent } from "../agents";
import { designSidekicks } from "./designSidekicks";
import { needsSidekickDesign, serializeSidekickRoster } from "./sidekicks";

/** Agents tried this session; a failed design waits for the next launch or a Regenerate. */
const tried = new Set<string>();

/**
 * Designs sidekicks once for each custom agent without a roster: one cheap model call, saved to
 * the agent's file so it never runs again. A failure saves nothing; the agent's helpers keep
 * faces derived from its own until the next try.
 */
export function useSidekickDesignPass(
  agents: ReadonlyArray<VznAgent>,
  saveAgent: (agent: ClaudeAgentDefinition) => Promise<boolean>,
) {
  const prepared = Option.getOrNull(usePreparedConnection(useWorkEnvironmentId()));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-time model call per new agent; its result is saved to the agent's file, not React state
  useEffect(() => {
    // Runs on every agent list, but `tried` lets each agent through once per session.
    const pending = agents.filter((agent) => needsSidekickDesign(agent) && !tried.has(agent.name));
    if (!prepared || pending.length === 0) return;
    for (const agent of pending) tried.add(agent.name);
    void (async () => {
      for (const agent of pending) {
        const designed = await designSidekicks(prepared, agent, agents);
        if (designed === null) continue;
        const {
          filePath: _filePath,
          label: _label,
          hex: _hex,
          faceId: _faceId,
          shapeId: _shapeId,
          accessoryId: _accessoryId,
          character: _character,
          portraitSpec: _portraitSpec,
          faceShape: _faceShape,
          ...definition
        } = agent;
        await saveAgent({ ...definition, sidekicks: serializeSidekickRoster(designed) });
      }
    })();
  }, [prepared, agents, saveAgent]);
}
