import type {
  EnvironmentId,
  MessageId,
  RunId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { turnItemOutputText } from "@t3tools/client-runtime/work-log/item-detail";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  BrainIcon,
  ChevronFirstIcon,
  ChevronLastIcon,
  CircleAlertIcon,
  FileDiffIcon,
  FilePenIcon,
  GitForkIcon,
  HistoryIcon,
  InfoIcon,
  ListChecksIcon,
  MessageSquareTextIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  TerminalIcon,
  Undo2Icon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";

import type { ToolCallDiffTarget } from "../../diffPanelStore";
import { cn } from "~/lib/utils";
import {
  deriveTimelineEntriesFromVisibleTurnItems,
  type TimelineEntriesInput,
} from "../../session-logic";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import { useTurnItemDetail } from "../../state/queries";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { formatShortTimestamp } from "../../timestampFormat";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import type { TurnDiffSummary } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import {
  deriveThreadReplay,
  filesTouchedThrough,
  formatReplayElapsed,
  linePatch,
  type ReplayStep,
  type ReplayStepKind,
  type ReplayTurn,
} from "./threadReplay.logic";

const KIND_ICON: Record<ReplayStepKind, LucideIcon> = {
  prompt: MessageSquareTextIcon,
  reply: BotIcon,
  thinking: BrainIcon,
  command: TerminalIcon,
  edit: FilePenIcon,
  tool: WrenchIcon,
  plan: ListChecksIcon,
  error: CircleAlertIcon,
  info: InfoIcon,
};

const KIND_TONE: Record<ReplayStepKind, string> = {
  prompt: "text-primary",
  reply: "text-foreground",
  thinking: "text-muted-foreground",
  command: "text-amber-500",
  edit: "text-diff-addition",
  tool: "text-sky-500",
  plan: "text-violet-500",
  error: "text-destructive-foreground",
  info: "text-muted-foreground",
};

const SPEEDS = [1, 2, 4] as const;
const BASE_STEP_MS = 1100;
const LIST_WINDOW = 120;

function useKindLabel() {
  const gt = useGT();
  return (kind: ReplayStepKind): string => {
    switch (kind) {
      case "prompt":
        return gt("You asked");
      case "reply":
        return gt("Reply", { $context: "the agent's reply in a chat" });
      case "thinking":
        return gt("Thinking", { $context: "the agent's reasoning step" });
      case "command":
        return gt("Command", { $context: "a shell command the agent ran" });
      case "edit":
        return gt("File edit");
      case "tool":
        return gt("Tool call");
      case "plan":
        return gt("Plan", { $context: "a plan the agent proposed" });
      case "error":
        return gt("Error", { $context: "a failed step" });
      case "info":
        return gt("Event", { $context: "a thread event, such as a compaction" });
    }
  };
}

export interface ThreadReplayDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly threadTitle: string;
  /** Null until the thread's detail may load. */
  readonly threadDetailRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems">;
  readonly workspaceRoot: string | undefined;
  readonly checkpoints: ReadonlyArray<TurnDiffSummary>;
  readonly revertTurnCountByUserMessageId: ReadonlyMap<MessageId, number>;
  readonly timestampFormat: TimestampFormat;
  readonly onShowInChat: (messageId: MessageId) => void;
  readonly onOpenToolDiff: (target: ToolCallDiffTarget) => void;
  readonly onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
  readonly onFork?:
    | ((input: { readonly sourceThreadId: ThreadId; readonly runId: RunId }) => Promise<void>)
    | undefined;
  readonly onRewind?: ((turnCount: number, messageId: MessageId) => void) | undefined;
}

/** Scrub through everything a thread did, step by step, and branch off from any turn. */
export function ThreadReplayDialog(props: ThreadReplayDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup
        className="h-[min(860px,calc(100dvh-4rem))] w-[min(1280px,calc(100vw-3rem))] max-w-none overflow-hidden"
        data-testid="thread-replay"
      >
        {props.open ? <ThreadReplayContent {...props} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

function ThreadReplayContent(props: ThreadReplayDialogProps) {
  const gt = useGT();
  const kindLabel = useKindLabel();
  // Live turn items carry the reply and reasoning text the quiet structure leaves out.
  const visibleTurnItems = useTimelineVisibleTurnItems(props.threadDetailRef);
  const entries = deriveTimelineEntriesFromVisibleTurnItems({
    ...props.entriesInput,
    visibleTurnItems,
  });
  const replay = deriveThreadReplay({ entries, checkpoints: props.checkpoints });
  const { steps, turns } = replay;
  const lastIndex = steps.length - 1;
  const [rawIndex, setIndex] = useState(lastIndex);
  const index = Math.min(Math.max(rawIndex, 0), Math.max(lastIndex, 0));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [forking, setForking] = useState(false);
  const step = steps[index];
  const turn = step?.turn != null ? turns[step.turn - 1] : undefined;
  const firstAt = steps[0]?.createdAt ?? null;
  const lastAt = steps.at(-1)?.createdAt ?? null;

  const isPlaying = playing && index < lastIndex;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- playback advances on a timer, an external clock
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(() => setIndex(index + 1), BASE_STEP_MS / speed);
    return () => window.clearTimeout(timer);
  }, [isPlaying, index, speed]);

  if (step === undefined) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <HistoryIcon className="size-6 text-muted-foreground" />
        <DialogTitle>
          <T>Nothing to replay yet</T>
        </DialogTitle>
        <DialogDescription>
          <T>Once this thread has run, you can scrub through every step here.</T>
        </DialogDescription>
      </div>
    );
  }

  const goTo = (next: number) => setIndex(Math.min(Math.max(next, 0), lastIndex));
  const goToTurn = (direction: 1 | -1) => {
    const currentTurn = step.turn ?? 0;
    if (direction === -1 && turn && index > turn.firstStep) return goTo(turn.firstStep);
    const target = turns[currentTurn - 1 + direction];
    if (target) goTo(target.firstStep);
    else goTo(direction === 1 ? lastIndex : 0);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement && event.target.type !== "range") return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      setPlaying(false);
      if (event.shiftKey) goToTurn(direction);
      else goTo(index + direction);
    } else if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      setPlaying((value) => !value);
    } else if (event.key === "Home") {
      event.preventDefault();
      goTo(0);
    } else if (event.key === "End") {
      event.preventDefault();
      goTo(lastIndex);
    }
  };

  const touched = filesTouchedThrough(steps, index);
  const shortPath = (path: string) => formatWorkspaceRelativePath(path, props.workspaceRoot);
  const shortText = (text: string) => shortenWorkspacePaths(text, props.workspaceRoot);
  const rewindTurnCount =
    turn?.userMessageId != null
      ? props.revertTurnCountByUserMessageId.get(turn.userMessageId)
      : undefined;
  const listStart = Math.max(0, index - LIST_WINDOW / 2);
  const listSteps = steps.slice(listStart, listStart + LIST_WINDOW);

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-5 pt-4 pb-3 pe-12">
        <HistoryIcon className="size-4 self-center text-primary" />
        <DialogTitle>
          <T>Replay</T>
        </DialogTitle>
        <div className="min-w-0 truncate">
          <DialogDescription>{props.threadTitle}</DialogDescription>
        </div>
        <span className="ms-auto font-mono text-muted-foreground text-xs tabular-nums">
          {gt("Step {step} of {total}", { step: index + 1, total: steps.length })}
          {turn
            ? ` · ${gt("Turn {turn} of {turns}", { turn: turn.turn, turns: turns.length })}`
            : ""}
          {firstAt && lastAt
            ? ` · ${formatReplayElapsed(firstAt, step.createdAt)} / ${formatReplayElapsed(firstAt, lastAt)}`
            : ""}
        </span>
      </header>

      <ReplayScrubber
        steps={steps}
        turns={turns}
        index={index}
        onScrub={(next) => {
          setPlaying(false);
          goTo(next);
        }}
      />

      <div className="flex items-center gap-1 border-b px-4 py-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Previous turn")}
          title={gt("Previous turn")}
          onClick={() => {
            setPlaying(false);
            goToTurn(-1);
          }}
        >
          <ChevronFirstIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Previous step")}
          title={gt("Previous step")}
          disabled={index === 0}
          onClick={() => {
            setPlaying(false);
            goTo(index - 1);
          }}
        >
          <SkipBackIcon />
        </Button>
        <Button
          size="icon-sm"
          variant={isPlaying ? "secondary" : "default"}
          aria-label={isPlaying ? gt("Pause") : gt("Play", { $context: "start replay playback" })}
          onClick={() => {
            if (!isPlaying && index >= lastIndex) setIndex(0);
            setPlaying(!isPlaying);
          }}
        >
          {isPlaying ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Next step")}
          title={gt("Next step")}
          disabled={index >= lastIndex}
          onClick={() => {
            setPlaying(false);
            goTo(index + 1);
          }}
        >
          <SkipForwardIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("Next turn")}
          title={gt("Next turn")}
          onClick={() => {
            setPlaying(false);
            goToTurn(1);
          }}
        >
          <ChevronLastIcon />
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="ms-1"
          aria-label={gt("Playback speed {speed}x", { speed })}
          onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!)}
        >
          {speed}×
        </Button>
        <span className="ms-2 hidden text-muted-foreground text-xs md:inline">
          <T>← → step · Shift jumps turns · Space plays</T>
        </span>
        <div className="ms-auto flex items-center gap-1.5">
          {step.revealMessageId ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onShowInChat(step.revealMessageId!)}
            >
              <MessageSquareTextIcon />
              <T>Show in chat</T>
            </Button>
          ) : null}
          {props.onFork && turn?.forkSource ? (
            <Button
              size="xs"
              variant="outline"
              disabled={forking}
              title={gt("Start a new thread with everything up to the end of turn {turn}", {
                turn: turn.turn,
              })}
              onClick={() => {
                const source = turn.forkSource;
                if (!source || !props.onFork) return;
                setForking(true);
                void props.onFork(source).finally(() => setForking(false));
              }}
            >
              <GitForkIcon />
              <T>Fork from here</T>
            </Button>
          ) : null}
          {props.onRewind && turn?.userMessageId && rewindTurnCount !== undefined ? (
            <Button
              size="xs"
              variant="outline"
              title={gt("Undo turn {turn} and everything after it, and put its prompt back", {
                turn: turn.turn,
              })}
              onClick={() => props.onRewind?.(rewindTurnCount, turn.userMessageId!)}
            >
              <Undo2Icon />
              <T>Rewind to this turn</T>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(220px,280px)_minmax(0,1fr)] lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)_minmax(220px,280px)]">
        <ol
          aria-label={gt("Steps")}
          className="hidden min-h-0 overflow-y-auto border-e py-1 md:block"
        >
          {listSteps.map((item, offset) => {
            const itemIndex = listStart + offset;
            const Icon = KIND_ICON[item.kind];
            const startsTurn = item.turn !== null && turns[item.turn - 1]?.firstStep === itemIndex;
            return (
              <li key={item.id}>
                {startsTurn ? (
                  <div className="px-3 pt-2 pb-1 font-medium text-3xs text-muted-foreground uppercase tracking-wider">
                    <T>
                      Turn <Var>{item.turn}</Var>
                    </T>
                  </div>
                ) : null}
                <button
                  type="button"
                  ref={itemIndex === index ? scrollIntoNearestView : undefined}
                  data-current={itemIndex === index}
                  onClick={() => {
                    setPlaying(false);
                    goTo(itemIndex);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1 text-start text-xs hover:bg-accent/60",
                    itemIndex === index && "bg-accent text-accent-foreground",
                    itemIndex > index && "opacity-45",
                  )}
                >
                  <Icon className={cn("size-3.5 shrink-0", KIND_TONE[item.kind])} />
                  <span className="min-w-0 flex-1 truncate">
                    {shortText(stepSummary(item, kindLabel))}
                  </span>
                  {item.failed ? (
                    <CircleAlertIcon className="size-3 shrink-0 text-destructive-foreground" />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ol>

        <ReplayStepDetail
          step={step}
          firstAt={firstAt}
          kindLabel={kindLabel}
          timestampFormat={props.timestampFormat}
          shortPath={shortPath}
          shortText={shortText}
          workspaceRoot={props.workspaceRoot}
          environmentId={props.environmentId}
          onOpenToolDiff={props.onOpenToolDiff}
        />

        <aside className="hidden min-h-0 flex-col gap-4 overflow-y-auto border-s p-4 lg:flex">
          <section>
            <h3 className="mb-2 font-medium text-muted-foreground text-xs">
              <T>Files touched so far</T>
            </h3>
            {touched.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                <T>No files edited yet.</T>
              </p>
            ) : (
              <ul className="space-y-0.5">
                {touched.map((file) => (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-start font-mono text-2xs hover:bg-accent/60",
                        file.lastStep === index && "text-diff-addition",
                      )}
                      aria-label={gt("Go to the last edit of {path}", { path: file.path })}
                      onClick={() => {
                        setPlaying(false);
                        goTo(file.lastStep);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">{shortPath(file.path)}</span>
                      {file.edits > 1 ? (
                        <span className="shrink-0 text-muted-foreground">×{file.edits}</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {turn ? <ReplayTurnChanges turn={turn} onOpenTurnDiff={props.onOpenTurnDiff} /> : null}
        </aside>
      </div>
    </div>
  );
}

function scrollIntoNearestView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

function shortenWorkspacePaths(text: string, workspaceRoot: string | undefined): string {
  if (!workspaceRoot) return text;
  const root = workspaceRoot.replace(/[\\/]+$/, "");
  return root.length > 1 ? text.replaceAll(`${root}/`, "").replaceAll(`${root}\\`, "") : text;
}

function stepSummary(step: ReplayStep, kindLabel: (kind: ReplayStepKind) => string): string {
  if (step.kind === "edit" && step.files[0]) {
    const name = step.files[0].path.split(/[\\/]/).at(-1) ?? step.files[0].path;
    return step.files.length > 1 ? `${name} +${step.files.length - 1}` : name;
  }
  if (step.kind === "command" && step.command) return step.command;
  if ((step.kind === "prompt" || step.kind === "reply" || step.kind === "plan") && step.body) {
    return step.body.split("\n", 1)[0]!.replace(/^#+\s+/, "");
  }
  return step.title ?? kindLabel(step.kind);
}

function ReplayScrubber(props: {
  readonly steps: ReadonlyArray<ReplayStep>;
  readonly turns: ReadonlyArray<ReplayTurn>;
  readonly index: number;
  readonly onScrub: (index: number) => void;
}) {
  const gt = useGT();
  const { steps, turns, index } = props;
  const span = Math.max(steps.length - 1, 1);
  const percent = (at: number) => `${(at / span) * 100}%`;
  // One marker per visible slot is enough; long threads would otherwise draw thousands.
  const markers = new Map<number, ReplayStepKind>();
  steps.forEach((step, at) => {
    if (step.kind !== "edit" && step.kind !== "error" && step.kind !== "prompt") return;
    const slot = Math.round((at / span) * 400);
    const existing = markers.get(slot);
    if (existing === "error" || (existing === "prompt" && step.kind === "edit")) return;
    markers.set(slot, step.failed ? "error" : step.kind);
  });
  return (
    <div className="px-5 pt-3 pb-2">
      <div className="relative h-7">
        <div className="absolute inset-x-0 top-3 h-1 rounded-full bg-muted" />
        <div
          className="absolute start-0 top-3 h-1 rounded-full bg-primary/70"
          style={{ width: percent(index) }}
        />
        {turns.map((turn) => (
          <div
            key={turn.runId}
            aria-hidden
            className="absolute top-1.5 h-4 w-px bg-border"
            style={{ left: percent(turn.firstStep) }}
          />
        ))}
        {[...markers].map(([slot, kind]) => (
          <div
            key={slot}
            aria-hidden
            className={cn(
              "absolute top-[9px] size-1.5 -translate-x-1/2 rounded-full",
              kind === "error"
                ? "bg-destructive"
                : kind === "prompt"
                  ? "bg-primary"
                  : "bg-diff-addition",
            )}
            style={{ left: `${slot / 4}%` }}
          />
        ))}
        <div
          aria-hidden
          className="pointer-events-none absolute top-1 size-4 -translate-x-1/2 rounded-full border-2 border-primary bg-background shadow"
          style={{ left: percent(index) }}
        />
        <input
          type="range"
          min={0}
          max={steps.length - 1}
          value={index}
          aria-label={gt("Replay position")}
          aria-valuetext={gt("Step {step} of {total}", { step: index + 1, total: steps.length })}
          onChange={(event) => props.onScrub(Number(event.currentTarget.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <div className="mt-1 flex justify-between text-3xs text-muted-foreground">
        <span>
          <T>Start</T>
        </span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-primary" />
            <T>prompts</T>
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-diff-addition" />
            <T>edits</T>
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-destructive" />
            <T>errors</T>
          </span>
        </span>
        <span>
          <T>Now</T>
        </span>
      </div>
    </div>
  );
}

function ReplayStepDetail(props: {
  readonly step: ReplayStep;
  readonly firstAt: string | null;
  readonly kindLabel: (kind: ReplayStepKind) => string;
  readonly timestampFormat: TimestampFormat;
  readonly shortPath: (path: string) => string;
  readonly shortText: (text: string) => string;
  readonly workspaceRoot: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly onOpenToolDiff: (target: ToolCallDiffTarget) => void;
}) {
  const { step } = props;
  const Icon = KIND_ICON[step.kind];
  // The wire leaves out edit patches and long command output; fetch them for the shown step only.
  const detailRef = step.outputRef ?? (step.patch === null ? step.toolDiff : null);
  const detail = useTurnItemDetail(
    detailRef === null ? null : { environmentId: props.environmentId, ...detailRef },
  );
  const fetched = detail.data?.item;
  const output =
    fetched?.type === "command_execution"
      ? (turnItemOutputText(fetched) ?? step.output)
      : step.output;
  const patch =
    fetched?.type === "file_change"
      ? fetched.diffStr?.trim()
        ? fetched.diffStr
        : linePatch(fetched.oldStr, fetched.newStr)
      : step.patch;
  return (
    <section className="min-h-0 overflow-y-auto p-5" aria-live="polite">
      <div className="mb-3 flex items-center gap-2">
        <span
          className={cn(
            "flex size-7 items-center justify-center rounded-md bg-muted",
            KIND_TONE[step.kind],
          )}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-sm">
            {step.title && step.kind !== "prompt" && step.kind !== "reply"
              ? props.shortText(step.title)
              : props.kindLabel(step.kind)}
          </div>
          <div className="font-mono text-2xs text-muted-foreground tabular-nums">
            {formatShortTimestamp(step.createdAt, props.timestampFormat)}
            {props.firstAt ? ` · +${formatReplayElapsed(props.firstAt, step.createdAt)}` : ""}
          </div>
        </div>
        {step.failed ? (
          <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive-foreground text-xs">
            <T>Failed</T>
          </span>
        ) : null}
      </div>

      {step.command ? (
        <pre className="mb-3 overflow-x-auto rounded-md bg-muted/60 px-3 py-2 font-mono text-xs">
          <span className="select-none text-muted-foreground">$ </span>
          {step.command}
        </pre>
      ) : null}

      {step.body && (step.kind === "reply" || step.kind === "plan") ? (
        <ChatMarkdown text={step.body} cwd={props.workspaceRoot} className="mb-3" />
      ) : step.body ? (
        <div
          className={cn(
            "mb-3 whitespace-pre-wrap break-words text-sm leading-relaxed",
            step.kind === "prompt" && "rounded-md border bg-primary/5 px-3 py-2",
            step.kind === "thinking" && "text-muted-foreground italic",
          )}
        >
          {step.body}
        </div>
      ) : null}

      {step.files.length > 0 ? (
        <ul className="mb-3 space-y-1">
          {step.files.map((file) => (
            <li key={file.path} className="flex items-center gap-2 font-mono text-xs">
              <FilePenIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{props.shortPath(file.path)}</span>
              {file.additions !== null || file.deletions !== null ? (
                <span className="shrink-0">
                  <span className="text-diff-addition">
                    +{formatDiffCount(file.additions ?? 0)}
                  </span>{" "}
                  <span className="text-diff-deletion">
                    -{formatDiffCount(file.deletions ?? 0)}
                  </span>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {step.toolDiff ? (
        <Button
          size="xs"
          variant="outline"
          className="mb-3"
          onClick={() => step.toolDiff && props.onOpenToolDiff(step.toolDiff)}
        >
          <FileDiffIcon />
          <T>Open diff</T>
        </Button>
      ) : null}

      {patch ? <ReplayPatch patch={props.shortText(patch.trimEnd())} /> : null}

      {output ? (
        <pre className="max-h-72 overflow-auto rounded-md border bg-background px-3 py-2 font-mono text-2xs text-muted-foreground">
          {output.length > 8000 ? `${output.slice(0, 8000)}…` : output}
        </pre>
      ) : null}
    </section>
  );
}

function ReplayPatch({ patch }: { readonly patch: string }) {
  const lines = patch.split("\n").slice(0, 300);
  return (
    <pre className="mb-3 max-h-96 overflow-auto rounded-md border bg-background py-1 font-mono text-2xs">
      {lines.map((line, at) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- patch lines repeat and never reorder
          key={at}
          className={cn(
            "px-3",
            line.startsWith("+") &&
              !line.startsWith("+++") &&
              "bg-diff-addition/10 text-diff-addition",
            line.startsWith("-") &&
              !line.startsWith("---") &&
              "bg-diff-deletion/10 text-diff-deletion",
            line.startsWith("@@") && "text-muted-foreground",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}

function ReplayTurnChanges(props: {
  readonly turn: ReplayTurn;
  readonly onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  const gt = useGT();
  const { turn } = props;
  const files = turn.checkpoint?.files ?? [];
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 font-medium text-muted-foreground text-xs">
          <T>
            Turn <Var>{turn.turn}</Var> changes
          </T>
        </h3>
        {files.length > 0 ? (
          <Button size="xs" variant="ghost" onClick={() => props.onOpenTurnDiff(turn.runId)}>
            <FileDiffIcon />
            <T>Open diff</T>
          </Button>
        ) : null}
      </div>
      {files.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {turn.checkpoint === null
            ? gt("This turn has no saved snapshot.")
            : gt("This turn changed no files.")}
        </p>
      ) : (
        <ul className="space-y-0.5">
          {files.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-start font-mono text-2xs hover:bg-accent/60"
                onClick={() => props.onOpenTurnDiff(turn.runId, file.path)}
              >
                <span className="min-w-0 flex-1 truncate">{file.path}</span>
                <span className="shrink-0 text-diff-addition">
                  +{formatDiffCount(file.additions)}
                </span>
                <span className="shrink-0 text-diff-deletion">
                  -{formatDiffCount(file.deletions)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
