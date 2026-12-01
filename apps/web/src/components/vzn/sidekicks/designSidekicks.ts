import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { generateEnvironmentSidekicks } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentSidekicksRequest } from "@t3tools/contracts";

import { runEnvironmentSpeech } from "../../../speech/runEnvironmentSpeech";
import type { VznAgent } from "../agents";
import { parseDesignedSidekicks, sidekickFaceSchema, type SidekickEntry } from "./sidekicks";

/** What the small model is told about an agent: who it is and the face it wears. */
function sidekickDesignRequest(
  agent: VznAgent,
  crew: ReadonlyArray<Pick<VznAgent, "label">>,
): EnvironmentSidekicksRequest {
  const face = agent.portraitSpec
    ? JSON.stringify(agent.portraitSpec)
    : JSON.stringify({
        color: agent.color,
        face: agent.faceId,
        shape: agent.shapeId,
        accessory: agent.accessoryId,
      });
  return {
    name: agent.label.slice(0, 80),
    description: agent.description.slice(0, 2_000),
    ...(agent.role ? { role: agent.role.slice(0, 80) } : {}),
    ...(agent.color ? { color: agent.color.slice(0, 40) } : {}),
    hex: agent.hex,
    ...(face.length <= 16_000 ? { face } : {}),
    faceSchema: sidekickFaceSchema(),
    avoid: crew.map((member) => member.label.slice(0, 80)).slice(0, 40),
  };
}

/**
 * One cheap model call for three sidekicks, checked strictly. Null on any failure (no model,
 * a bad reply, nothing usable), and the caller keeps the derived faces.
 */
export async function designSidekicks(
  prepared: PreparedConnection,
  agent: VznAgent,
  crew: ReadonlyArray<Pick<VznAgent, "label">>,
): Promise<ReadonlyArray<SidekickEntry> | null> {
  const request = sidekickDesignRequest(agent, crew);
  try {
    const { reply } = await runEnvironmentSpeech(generateEnvironmentSidekicks(prepared, request));
    return parseDesignedSidekicks(reply, request.avoid);
  } catch {
    return null;
  }
}
