import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { AgentFace } from "./AgentFace";
import { agentForThread, agentState, taskState, taskTitle } from "./agents";
import { useAgentWorkspace } from "./useAgentWorkspace";
import { NewTaskDialog, TaskStateLabel, VznPage } from "./VznParts";

export function VznTasksPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { timestampFormat } = usePrimarySettings();
  const { agents, byAgent, threads, projects, startTask } = useAgentWorkspace();
  const busy = new Set(
    agents
      .filter((agent) => agentState(byAgent.get(agent.name) ?? []) === "working")
      .map((agent) => agent.name),
  );
  const [creating, setCreating] = useState(false);
  const running = threads.filter((thread) => taskState(thread) === "running").length;

  return (
    <VznPage
      title={gt("Tasks")}
      subtitle={
        <T>
          <Var>{threads.length}</Var> tasks · <Var>{running}</Var> running
        </T>
      }
      actions={
        <Button size="sm" disabled={agents.length === 0} onClick={() => setCreating(true)}>
          <PlusIcon />
          <T>New task</T>
        </Button>
      }
    >
      {threads.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          <T>
            No tasks yet. Start one and pick the agent that should do it. Each task runs as its own
            thread.
          </T>
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <T>ID</T>
              </TableHead>
              <TableHead>
                <T>Task</T>
              </TableHead>
              <TableHead>
                <T>Owner</T>
              </TableHead>
              <TableHead>
                <T>Status</T>
              </TableHead>
              <TableHead>
                <T>Started</T>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {threads.map((thread, index) => {
              const agent = agentForThread(thread, agents);
              return (
                <TableRow
                  key={`${thread.environmentId}:${thread.id}`}
                  className="cursor-pointer"
                  onClick={() =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(
                        scopeThreadRef(thread.environmentId, thread.id),
                      ),
                    })
                  }
                >
                  <TableCell>
                    <span className="font-mono text-muted-foreground text-xs">
                      {gt("TASK-{number}", { number: threads.length - index })}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-md truncate">{taskTitle(thread)}</span>
                  </TableCell>
                  <TableCell>
                    {agent ? (
                      <span className="inline-flex items-center gap-2">
                        <AgentFace agent={agent} size={18} />
                        {agent.label}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <TaskStateLabel state={taskState(thread)} />
                  </TableCell>
                  <TableCell>
                    <span className="text-muted-foreground text-xs">
                      {formatShortTimestamp(thread.createdAt, timestampFormat)}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {creating ? (
        <NewTaskDialog
          open
          onOpenChange={setCreating}
          agents={agents}
          busy={busy}
          projects={projects}
          onStart={startTask}
        />
      ) : null}
    </VznPage>
  );
}
