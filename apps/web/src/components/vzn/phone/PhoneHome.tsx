import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { isListedThreadLineage } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { BellIcon, ChevronRightIcon, MessageCircleQuestionIcon, PenSquareIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useProjects, useVisibleThreadShells } from "../../../state/entities";
import { usePrimaryEnvironment } from "../../../state/environments";
import { environmentThreadDetails, threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { ProjectFavicon } from "../../ProjectFavicon";
import { Button } from "../../ui/button";
import { SidebarInset } from "../../ui/sidebar";
import { AgentFace } from "../AgentFace";
import { agentForThread, agentState, taskTitle, threadsByAgent, type VznAgent } from "../agents";
import { useSpaceActions, useSpaceEntries } from "../SpaceParts";
import { useVznAgents } from "../useAgentWorkspace";
import { webPushSupport } from "./phonePush";

const RECENT_COUNT = 8;

type ProjectLookup = ReadonlyMap<string, ReturnType<typeof useProjects>[number]>;

const projectKey = (environmentId: string, projectId: string) => `${environmentId}:${projectId}`;

function greeting(gt: ReturnType<typeof useGT>) {
  const hour = new Date().getHours();
  if (hour < 5) return gt("Up late");
  if (hour < 12) return gt("Good morning");
  if (hour < 18) return gt("Good afternoon");
  return gt("Good evening");
}

/**
 * Home on a phone: what needs you first, then what's running, your Spaces, recent threads and
 * the crew. Desktop keeps opening a new chat from the index instead.
 */
export function PhoneHome({ onNewChat }: { readonly onNewChat: () => void }) {
  const gt = useGT();
  const host = usePrimaryEnvironment();
  const projects = useProjects();
  const allThreads = useVisibleThreadShells();
  const { agents } = useVznAgents();
  const spaces = useSpaceEntries().filter((entry) => !entry.archived);
  const spaceActions = useSpaceActions();
  const projectByKey: ProjectLookup = new Map(
    projects.map((project) => [projectKey(project.environmentId, project.id), project]),
  );
  const threads = allThreads.filter(
    (thread) =>
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      isListedThreadLineage(thread.lineage) &&
      projectByKey.get(projectKey(thread.environmentId, thread.projectId))?.isScratch !== true,
  );
  const needsYou = threads
    .filter((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const working = threads
    .filter(
      (thread) =>
        threadRuntimeIsActive(thread.runtime) &&
        !thread.hasPendingApprovals &&
        !thread.hasPendingUserInput,
    )
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const busy = new Set([...needsYou, ...working].map((thread) => thread.id));
  const recent = threads
    .filter((thread) => !busy.has(thread.id))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RECENT_COUNT);
  const byAgent = threadsByAgent(allThreads, agents);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-safe pb-safe">
        <header className="flex items-center gap-2 px-4 pt-3 pb-1">
          {/* The app's floating sidebar button sits here. */}
          <span className="size-9" aria-hidden />
          <span className="flex-1" />
          {host ? (
            <span className="inline-flex max-w-[60%] items-center gap-1.5 truncate rounded-full border border-border/70 bg-card px-3 py-1 text-muted-foreground text-xs">
              <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
              <span className="truncate">
                <T>
                  on <Var>{host.label}</Var>
                </T>
              </span>
            </span>
          ) : null}
        </header>

        <section className="px-5 pt-3 pb-5">
          <h1 className="font-semibold text-3xl leading-tight tracking-tight">{greeting(gt)}</h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {needsYou.length > 0 && working.length > 0 ? (
              <T>
                <Var>{needsYou.length}</Var> waiting on you · <Var>{working.length}</Var> working
              </T>
            ) : needsYou.length > 0 ? (
              <T>
                <Var>{needsYou.length}</Var> waiting on you
              </T>
            ) : working.length > 0 ? (
              <T>
                Nothing needs you. <Var>{working.length}</Var> working.
              </T>
            ) : (
              <T>All quiet. Start something new below.</T>
            )}
          </p>
        </section>

        {agents.length > 0 ? (
          <PhoneCrewStrip
            agents={agents}
            stateOf={(agent) => agentState(byAgent.get(agent.name) ?? [])}
          />
        ) : null}

        <PhonePushNudge />

        {needsYou.length > 0 ? (
          <PhoneSection title={gt("Needs you")} count={needsYou.length} tone="warning">
            <div className="grid gap-2.5">
              {needsYou.map((thread) => (
                <NeedsYouCard
                  key={thread.id}
                  thread={thread}
                  agent={agentForThread(thread, agents)}
                  project={projectByKey.get(projectKey(thread.environmentId, thread.projectId))}
                />
              ))}
            </div>
          </PhoneSection>
        ) : null}

        {working.length > 0 ? (
          <PhoneSection title={gt("Working")} count={working.length}>
            <ThreadList threads={working} agents={agents} projectByKey={projectByKey} live />
          </PhoneSection>
        ) : null}

        {spaces.length > 0 ? (
          <PhoneSection
            title={gt("Spaces")}
            action={
              <Link to="/agent-projects" className="text-muted-foreground text-xs">
                <T>See all</T>
              </Link>
            }
          >
            <div className="-mx-5 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {spaces.slice(0, 10).map((entry) => (
                <button
                  key={projectKey(entry.project.environmentId, entry.project.id)}
                  type="button"
                  onClick={() => spaceActions.open(entry)}
                  className="flex w-40 shrink-0 snap-start flex-col gap-3 rounded-2xl border border-border/70 bg-card p-3.5 text-start active:scale-[0.98] active:bg-accent"
                >
                  <ProjectFavicon project={entry.project} className="size-6" />
                  <span className="line-clamp-2 min-h-10 font-medium text-sm leading-5">
                    {entry.project.title}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs">
                    {entry.needsYou > 0 ? (
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-warning tabular-nums">
                        <T>
                          <Var>{entry.needsYou}</Var> need you
                        </T>
                      </span>
                    ) : entry.working > 0 ? (
                      <span className="rounded-full bg-info/15 px-2 py-0.5 text-info tabular-nums">
                        <T>
                          <Var>{entry.working}</Var> working
                        </T>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        <T>
                          <Var>{entry.threads.length}</Var> threads
                        </T>
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </PhoneSection>
        ) : null}

        {recent.length > 0 ? (
          <PhoneSection title={gt("Recent")}>
            <ThreadList threads={recent} agents={agents} projectByKey={projectByKey} />
          </PhoneSection>
        ) : null}
        {/* Room for the New chat bar. */}
        <div aria-hidden className="h-24" />
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 bg-linear-to-t from-background via-background/90 to-transparent pb-safe">
        <div className="px-5 pt-8 pb-4">
          <Button size="xl" className="pointer-events-auto w-full" onClick={onNewChat}>
            <PenSquareIcon />
            <T>New chat</T>
          </Button>
        </div>
      </div>
    </SidebarInset>
  );
}

function PhoneSection({
  title,
  count,
  tone,
  action,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly tone?: "warning";
  readonly action?: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="px-5 pb-6">
      <div className="mb-2.5 flex items-center gap-2">
        <h2 className="font-semibold text-xs text-muted-foreground uppercase tracking-wider">
          {title}
        </h2>
        {count !== undefined ? (
          <span
            className={cn(
              "rounded-full px-1.5 text-2xs tabular-nums",
              tone === "warning" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground",
            )}
          >
            {count}
          </span>
        ) : null}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

function PhoneCrewStrip({
  agents,
  stateOf,
}: {
  readonly agents: ReadonlyArray<VznAgent>;
  readonly stateOf: (agent: VznAgent) => ReturnType<typeof agentState>;
}) {
  const gt = useGT();
  return (
    <section aria-label={gt("Crew")} className="pb-5">
      <div className="flex gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {agents.map((agent) => {
          const state = stateOf(agent);
          return (
            <Link
              key={agent.name}
              to="/agents"
              className="flex w-14 shrink-0 flex-col items-center gap-1.5"
            >
              <span
                className={cn(
                  "relative grid size-14 place-items-center rounded-2xl border bg-card",
                  state === "needs-you"
                    ? "border-warning/60"
                    : state === "working"
                      ? "border-info/50"
                      : "border-border/70",
                )}
              >
                <AgentFace agent={agent} state={state} size={34} animated={state === "working"} />
                {state !== "idle" ? (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-background",
                      state === "needs-you"
                        ? "bg-warning"
                        : state === "working"
                          ? "bg-info"
                          : "bg-destructive",
                    )}
                  />
                ) : null}
              </span>
              <span className="w-full truncate text-center text-2xs text-muted-foreground">
                {agent.label.split(" ")[0]}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function PhonePushNudge() {
  const navigate = useNavigate();
  if (webPushSupport() === "unsupported" || readDismissed()) return null;
  return (
    <div className="px-5 pb-6">
      <button
        type="button"
        onClick={() => void navigate({ to: "/settings/general", hash: "phone-notifications" })}
        className="flex w-full items-center gap-3 rounded-2xl border border-primary/25 bg-primary/8 p-3.5 text-start active:bg-primary/12"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
          <BellIcon className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-sm">
            <T>Get a buzz when your crew needs you</T>
          </span>
          <span className="block text-muted-foreground text-xs">
            <T>Turn on phone notifications</T>
          </span>
        </span>
        <ChevronRightIcon className="size-4 text-muted-foreground" />
      </button>
    </div>
  );
}

const DISMISS_KEY = "vzn:phone-push-enabled";
function readDismissed() {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "true";
  } catch {
    return false;
  }
}
export function rememberPhonePushEnabled(enabled: boolean) {
  try {
    if (enabled) window.localStorage.setItem(DISMISS_KEY, "true");
    else window.localStorage.removeItem(DISMISS_KEY);
  } catch {
    // Private mode: the nudge just keeps showing.
  }
}

function ThreadAvatar({
  thread,
  agent,
  project,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
  readonly project: ProjectLookup extends ReadonlyMap<string, infer P> ? P | undefined : never;
}) {
  if (agent) {
    return (
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted/60">
        <AgentFace agent={agent} size={26} />
      </span>
    );
  }
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted/60">
      {project ? (
        <ProjectFavicon project={project} className="size-5" />
      ) : (
        <span className="font-medium text-muted-foreground text-sm">
          {thread.title.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

function ThreadList({
  threads,
  agents,
  projectByKey,
  live = false,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly agents: ReadonlyArray<VznAgent>;
  readonly projectByKey: ProjectLookup;
  readonly live?: boolean;
}) {
  return (
    <ul className="overflow-hidden rounded-2xl border border-border/70 bg-card">
      {threads.map((thread) => {
        const project = projectByKey.get(projectKey(thread.environmentId, thread.projectId));
        return (
          <li key={thread.id} className="border-border/60 border-b last:border-b-0">
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
              className="flex min-h-15 items-center gap-3 px-3.5 py-2.5 active:bg-accent"
            >
              <ThreadAvatar
                thread={thread}
                agent={agentForThread(thread, agents)}
                project={project}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-base">{taskTitle(thread)}</span>
                <span className="flex items-center gap-1.5 truncate text-muted-foreground text-xs">
                  {live ? (
                    <span
                      aria-hidden
                      className="size-1.5 shrink-0 animate-pulse rounded-full bg-info"
                    />
                  ) : null}
                  <span className="truncate">{project?.title}</span>
                </span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/60" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function NeedsYouCard({
  thread,
  agent,
  project,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly agent: VznAgent | undefined;
  readonly project: ProjectLookup extends ReadonlyMap<string, infer P> ? P | undefined : never;
}) {
  const navigate = useNavigate();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const [busy, setBusy] = useState(false);
  const approval = pending?.approvals.find((request) => request.responseCapability === "live");
  const open = () =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  const decide = async (decision: "accept" | "decline") => {
    if (!approval) return;
    setBusy(true);
    await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: approval.requestId, decision },
    });
    setBusy(false);
  };

  return (
    <div className="rounded-2xl border border-warning/30 bg-warning/6 p-3.5">
      <button type="button" onClick={open} className="flex w-full items-center gap-3 text-start">
        <ThreadAvatar thread={thread} agent={agent} project={project} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-base">{taskTitle(thread)}</span>
          <span className="flex items-center gap-1 truncate text-warning text-xs">
            {thread.hasPendingUserInput ? (
              <>
                <MessageCircleQuestionIcon className="size-3.5 shrink-0" />
                <T>Has a question for you</T>
              </>
            ) : (
              <T>Needs your approval</T>
            )}
            {project ? (
              <span className="truncate text-muted-foreground"> · {project.title}</span>
            ) : null}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/60" />
      </button>
      <div className="mt-3 flex gap-2">
        {approval ? (
          <>
            <Button
              size="lg"
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => void decide("decline")}
            >
              <T>Deny</T>
            </Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => void decide("accept")}
            >
              <T>Approve</T>
            </Button>
          </>
        ) : (
          <Button size="lg" variant="outline" className="flex-1" onClick={open}>
            {thread.hasPendingUserInput ? <T>Answer</T> : <T>Review</T>}
          </Button>
        )}
      </div>
    </div>
  );
}
