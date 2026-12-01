import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useVisibleThreadShells } from "../../state/entities";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { crewThreadKey, flattenCrewTree } from "./crewTree";
import { useCrewTree } from "./useCrewTree";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { CrewNodeFace, CrewTree } from "./VznCrewTree";

/**
 * The open thread's crew: who it is (a sidekick shows by its roster name) and every subagent
 * under it, nested, with their live state, Stop and Message.
 */
export function VznThreadCrewTree(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const { agents, sendToThread } = useAgentWorkspace();
  const threads = useVisibleThreadShells();
  const key = crewThreadKey({ environmentId: props.environmentId, id: props.threadId });
  // Named across the whole crew, so a sidekick here has the same name as in Activity.
  const crew = useCrewTree(threads, agents);
  const alone = useCrewTree(threads, agents, [key]);
  const self = flattenCrewTree(crew).find((node) => node.key === key) ?? alone[0];
  if (!self || (self.children.length === 0 && self.kind !== "sidekick")) return null;
  return (
    <ThreadDetailsSection
      headingId="thread-details-crew-heading"
      title={gt("Crew", {
        $context: "thread details section: this thread's agent and its subagents",
      })}
      data-crew-tree="thread"
    >
      <div className="grid gap-1 px-1">
        {self.kind === "sidekick" && self.sidekick && self.agent ? (
          <div className="flex items-center gap-2 px-1.5 text-xs">
            <CrewNodeFace node={self} size={18} />
            <span className="font-medium">{self.name}</span>
            <span className="text-muted-foreground">
              {gt("sidekick of {agent}", { agent: self.agent.label })}
            </span>
          </div>
        ) : null}
        <CrewTree nodes={self.children} compact onSend={sendToThread} />
      </div>
    </ThreadDetailsSection>
  );
}
