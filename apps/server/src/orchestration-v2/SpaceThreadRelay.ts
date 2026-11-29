import {
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type ProjectId,
  type SpaceThreadUpdate,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  isSpaceFolder,
  isSpaceOrchestrator,
  relaysToSpace,
  spaceThreadUpdate,
  spaceUpdateNotification,
  spaceUpdateWakeText,
} from "./spaceUpdates.ts";

/** Updates that land this close together reach the orchestrator as one card. */
const BATCH_WINDOW = Duration.seconds(15);
const BATCH_MAX = 64;
const STILL_WORKING_MAX = 12;

type Relay = { readonly orchestratorId: ThreadId; readonly threadId: ThreadId };

/**
 * Posts a Space thread's turn into its orchestrator chat when the thread needs the user,
 * finishes or fails, the way a project's coordinator hears from its threads. Delegated tasks
 * are left out: their own completion and question wakes already reach the orchestrator.
 */
export class SpaceThreadRelay extends Context.Service<
  SpaceThreadRelay,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** The relay one event asks for, if any. */
    readonly relayFor: (event: OrchestrationV2DomainEvent) => Effect.Effect<Relay | null>;
    /** Posts one card into the orchestrator for these threads. */
    readonly post: (
      orchestratorId: ThreadId,
      threadIds: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/SpaceThreadRelay") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const namedProjectsRoot = path.resolve(config.baseDir, "projects");

  const inSpaceFolder = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projectStore.get(projectId);
    return Option.isSome(project) && isSpaceFolder(project.value.workspaceRoot, namedProjectsRoot);
  });

  const orchestratorOf = Effect.fnUntraced(function* (
    shell: NonNullable<Effect.Success<ReturnType<typeof projections.getThreadShell>>>,
  ) {
    const rootId = shell.lineage.rootThreadId;
    if (rootId !== shell.id) {
      const root = yield* projections.getThreadShell(rootId);
      if (root !== null && root.archivedAt === null && isSpaceOrchestrator(root)) return root.id;
    }
    // In a Space's own folder every thread belongs to the Space, however it was started.
    if (!(yield* inSpaceFolder(shell.projectId))) return null;
    const tops = (yield* projections.listActiveThreads(shell.projectId)).filter(
      (thread) => thread.lineage.parentThreadId === null && thread.id !== shell.id,
    );
    for (const top of tops) {
      const candidate = yield* projections.getThreadShell(top.id);
      if (candidate !== null && candidate.archivedAt === null && isSpaceOrchestrator(candidate)) {
        return candidate.id;
      }
    }
    return null;
  });

  const relayForThread = Effect.fn("SpaceThreadRelay.relayFor")(
    function* (event: OrchestrationV2DomainEvent) {
      const shell = yield* projections.getThreadShell(event.threadId);
      if (shell === null || !relaysToSpace(shell)) return null;
      // A wake for background progress, like a Monitor line, is routine.
      if (event.type === "run.updated" && shell.latestRunBackgroundWake === true) return null;
      const orchestratorId = yield* orchestratorOf(shell);
      return orchestratorId === null ? null : { orchestratorId, threadId: shell.id };
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("finding the Space of a thread update failed", {
            threadId: event.threadId,
            cause,
          }).pipe(Effect.as(null)),
        ),
      ),
  );

  // Every domain event passes here, so only a finished, failed or waiting thread reads anything.
  const relayFor: SpaceThreadRelay["Service"]["relayFor"] = (event) => {
    const relevant =
      event.type === "run.updated"
        ? event.payload.status === "completed" || event.payload.status === "failed"
        : event.type === "runtime-request.updated" &&
          event.payload.status === "pending" &&
          event.payload.kind !== "dynamic_tool_call";
    return relevant ? relayForThread(event) : Effect.succeed(null);
  };

  const stillWorking = Effect.fnUntraced(function* (
    orchestratorId: ThreadId,
    exclude: ReadonlySet<ThreadId>,
  ) {
    const orchestrator = yield* projections.getThreadShell(orchestratorId);
    if (orchestrator === null) return [];
    const wholeProject = yield* inSpaceFolder(orchestrator.projectId);
    const candidates = (yield* projections.listActiveThreads(orchestrator.projectId)).filter(
      (thread) =>
        thread.id !== orchestratorId &&
        !exclude.has(thread.id) &&
        (wholeProject || thread.lineage.rootThreadId === orchestratorId),
    );
    const working: SpaceThreadUpdate[] = [];
    for (const candidate of candidates) {
      if (working.length >= STILL_WORKING_MAX) break;
      const shell = yield* projections.getThreadShell(candidate.id);
      if (shell === null || shell.archivedAt !== null) continue;
      if (shell.lineage.sideChat === true || shell.lineage.workflowStep === true) continue;
      // A thread's own native subagents show inside it; the orchestrator's delegated tasks count.
      if (
        shell.lineage.relationshipToParent === "subagent" &&
        shell.lineage.parentThreadId !== orchestratorId
      ) {
        continue;
      }
      const update = spaceThreadUpdate(shell);
      if (update?.state === "working") working.push(update);
    }
    return working;
  });

  const post: SpaceThreadRelay["Service"]["post"] = Effect.fn("SpaceThreadRelay.post")(
    function* (orchestratorId, threadIds) {
      const orchestrator = yield* projections.getThreadShell(orchestratorId);
      if (orchestrator === null || orchestrator.archivedAt !== null) return;
      const reported: SpaceThreadUpdate[] = [];
      for (const threadId of new Set(threadIds)) {
        const shell = yield* projections.getThreadShell(threadId);
        if (shell === null || !relaysToSpace(shell)) continue;
        // Read now, not at the event: a question answered or a thread restarted in the
        // meantime has nothing left to report.
        const update = spaceThreadUpdate(shell);
        if (update !== null && update.state !== "working") reported.push(update);
      }
      if (reported.length === 0) return;
      const updates = [
        ...reported,
        ...(yield* stillWorking(orchestratorId, new Set(reported.map((u) => u.threadId)))),
      ];
      const key = `${orchestratorId}:${reported
        .map((update) => `${update.threadId}.${update.state}`)
        .join(",")}:${yield* Clock.currentTimeMillis}`;
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:space-update:${key}`),
        threadId: orchestratorId,
        messageId: MessageId.make(`message:space-update:${key}`),
        text: spaceUpdateWakeText(updates),
        notification: spaceUpdateNotification(updates),
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    },
    (effect, orchestratorId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("posting a Space update failed", { orchestratorId, cause }),
        ),
      ),
  );

  const start: SpaceThreadRelay["Service"]["start"] = Effect.fn("SpaceThreadRelay.start")(
    function* () {
      yield* forkParked(
        engine.streamDomainEvents.pipe(
          Stream.mapEffect(relayFor),
          Stream.filter((relay): relay is Relay => relay !== null),
          Stream.groupedWithin(BATCH_MAX, BATCH_WINDOW),
          Stream.runForEach((batch) => {
            const byOrchestrator = new Map<ThreadId, ThreadId[]>();
            for (const relay of batch) {
              const list = byOrchestrator.get(relay.orchestratorId) ?? [];
              list.push(relay.threadId);
              byOrchestrator.set(relay.orchestratorId, list);
            }
            return Effect.forEach(byOrchestrator, ([orchestratorId, threadIds]) =>
              post(orchestratorId, threadIds),
            );
          }),
          Effect.catchCause((cause) =>
            Effect.logWarning("Space update event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return { start, relayFor, post } satisfies SpaceThreadRelay["Service"];
});

export const layer = Layer.effect(SpaceThreadRelay, make);
