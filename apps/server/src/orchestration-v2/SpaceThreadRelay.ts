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

import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  isSpaceFolder,
  isSpaceOrchestrator,
  relaysToSpace,
  spaceRosterNotification,
  spaceRosterWakeText,
  spaceThreadUpdate,
  spaceUpdateNotification,
  spaceUpdateWakeText,
} from "./spaceUpdates.ts";

/** Updates that land this close together reach the orchestrator as one card. */
const BATCH_WINDOW = Duration.seconds(15);
const BATCH_MAX = 64;
const STILL_WORKING_MAX = 12;
const ROSTER_MAX = 30;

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
    /** After the orchestrator compacts, tells it where every thread in its Space stands. */
    readonly postRoster: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Keeps a Space's main chat named after the Space, never after its first message. */
    readonly nameMainChat: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Names every Space main chat after its Space, for chats titled before this existed. */
    readonly nameAllMainChats: () => Effect.Effect<void>;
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

  const threadsOf = Effect.fnUntraced(function* (
    orchestratorId: ThreadId,
    exclude: ReadonlySet<ThreadId>,
    keep: (update: SpaceThreadUpdate) => boolean,
    max: number,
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
    const kept: SpaceThreadUpdate[] = [];
    for (const candidate of candidates) {
      if (kept.length >= max) break;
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
      if (update !== null && keep(update)) kept.push(update);
    }
    return kept;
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
        ...(yield* threadsOf(
          orchestratorId,
          new Set(reported.map((u) => u.threadId)),
          (update) => update.state === "working",
          STILL_WORKING_MAX,
        )),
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

  const postRosterAfter = Effect.fn("SpaceThreadRelay.postRoster")(
    function* (threadId: ThreadId, compactionId: string) {
      const orchestrator = yield* projections.getThreadShell(threadId);
      if (
        orchestrator === null ||
        orchestrator.archivedAt !== null ||
        !isSpaceOrchestrator(orchestrator)
      ) {
        return;
      }
      const updates = yield* threadsOf(orchestrator.id, new Set(), () => true, ROSTER_MAX);
      if (updates.length === 0) return;
      // One wake per compaction: the commandId dedupes repeated updates of the same item.
      const key = `${orchestrator.id}:${compactionId}`;
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:space-roster:${key}`),
        threadId: orchestrator.id,
        messageId: MessageId.make(`message:space-roster:${key}`),
        text: spaceRosterWakeText(updates),
        notification: spaceRosterNotification(updates),
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("posting a Space thread list after compaction failed", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  // Every domain event passes here, so only a finished compaction reads anything.
  const postRoster: SpaceThreadRelay["Service"]["postRoster"] = (event) =>
    event.type === "turn-item.updated" &&
    event.payload.type === "compaction" &&
    event.payload.status === "completed"
      ? postRosterAfter(event.threadId, event.payload.id)
      : Effect.void;

  const nameAfterSpace = Effect.fnUntraced(function* (
    thread: { readonly id: ThreadId; readonly title: string },
    project: { readonly projectId: ProjectId; readonly title: string },
  ) {
    const title = project.title.trim();
    if (title === "" || thread.title === title) return;
    yield* engine.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(yield* randomUuidV4),
      threadId: thread.id,
      title,
    });
  });

  const nameMainChatOf = Effect.fn("SpaceThreadRelay.nameMainChat")(
    function* (threadId: ThreadId) {
      const shell = yield* projections.getThreadShell(threadId);
      if (shell === null || shell.archivedAt !== null || !isSpaceOrchestrator(shell)) return;
      const project = yield* projectStore.get(shell.projectId);
      if (Option.isSome(project)) yield* nameAfterSpace(shell, project.value);
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("naming a Space main chat failed", { threadId, cause }),
        ),
      ),
  );

  // A rename or a new title lands on these events; a run is when a Space renamed since shows up.
  const nameMainChat: SpaceThreadRelay["Service"]["nameMainChat"] = (event) =>
    (event.type === "thread.created" ||
      event.type === "thread.metadata-updated" ||
      event.type === "thread.tags-updated" ||
      event.type === "thread.unarchived") &&
    isSpaceOrchestrator(event.payload)
      ? nameMainChatOf(event.threadId)
      : event.type === "run.created"
        ? nameMainChatOf(event.threadId)
        : Effect.void;

  const nameAllMainChats: SpaceThreadRelay["Service"]["nameAllMainChats"] = Effect.fn(
    "SpaceThreadRelay.nameAllMainChats",
  )(
    function* () {
      const projects = new Map(
        (yield* projectStore.list()).map((project) => [project.projectId, project]),
      );
      for (const thread of (yield* projections.getShellSnapshot()).threads) {
        const project = projects.get(thread.projectId);
        if (project !== undefined && isSpaceOrchestrator(thread)) {
          yield* nameAfterSpace(thread, project);
        }
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("naming Space main chats failed", { cause })),
  );

  const start: SpaceThreadRelay["Service"]["start"] = Effect.fn("SpaceThreadRelay.start")(
    function* () {
      yield* forkParked(nameAllMainChats());
      yield* forkParked(
        engine.streamDomainEvents.pipe(
          Stream.tap(postRoster),
          Stream.tap(nameMainChat),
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

  return {
    start,
    relayFor,
    post,
    postRoster,
    nameMainChat,
    nameAllMainChats,
  } satisfies SpaceThreadRelay["Service"];
});

export const layer = Layer.effect(SpaceThreadRelay, make);
