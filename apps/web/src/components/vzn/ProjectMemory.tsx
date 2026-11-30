import {
  hasMemoryLine,
  memoryLineText,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  BookOpenIcon,
  BrainIcon,
  CheckIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { claudeProjectMemoryUpdate, claudeProjectNotes } from "../../state/claudeAgents";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { ToastVisual } from "../ui/toastVisual";
import { VoiceTextarea } from "./VoiceTextarea";
import { setMemorySuggestionChoice, useMemorySuggestionChoice } from "./memorySuggestions";

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** A project's memory.md with the edits the memory panel and the chat's Save cards make. */
export function useProjectMemory(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const gt = useGT();
  const notes = useEnvironmentQuery(
    projectId === null ? null : claudeProjectNotes({ environmentId, input: { projectId } }),
  );
  const update = useAtomCommand(claudeProjectMemoryUpdate);
  const [saving, setSaving] = useState(false);
  const run = async (
    edit: { kind: "append"; line: string } | { kind: "replace"; memory: string },
  ) => {
    if (projectId === null) return false;
    setSaving(true);
    const result = await update({ environmentId, input: { projectId, edit } });
    setSaving(false);
    notes.refresh();
    if (result._tag === "Success") return true;
    toastManager.add({ type: "error", title: gt("Could not save the project memory") });
    return false;
  };
  return {
    memory: notes.data?.memory ?? "",
    loaded: notes.data !== null,
    saving,
    append: (line: string) => run({ kind: "append", line }),
    replace: (memory: string) => run({ kind: "replace", memory }),
  };
}

type ProjectMemoryState = ReturnType<typeof useProjectMemory>;

export const withoutLine = (memory: string, index: number) =>
  memory
    .split("\n")
    .filter((_, at) => at !== index)
    .join("\n");

export const withLine = (memory: string, index: number, text: string) =>
  memory
    .split("\n")
    .map((line, at) => {
      if (at !== index) return line;
      const marker = LIST_MARKER.exec(line)?.[0] ?? (line.trimStart().startsWith("#") ? "" : "- ");
      return `${marker}${text.replace(/\s*\n\s*/g, " ").trim()}`;
    })
    .join("\n");

export function MemoryRow({
  line,
  onSave,
  onRemove,
  disabled,
  compact = false,
}: {
  readonly line: string;
  readonly onSave: (text: string) => void;
  readonly onRemove: () => void;
  readonly disabled: boolean;
  /** One line with a brain icon, for the Context panel's list. */
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const text = memoryLineText(line);
  const heading = line.trimStart().startsWith("#");
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      if (draft.trim() !== "" && draft.trim() !== text) onSave(draft);
      setDraft(null);
    };
    return (
      <form className="flex items-center gap-1" onSubmit={submit}>
        <Input
          size="sm"
          autoFocus
          value={draft}
          aria-label={gt("Memory line")}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setDraft(null);
          }}
        />
        <Button type="submit" size="icon-xs" variant="ghost" aria-label={gt("Save")}>
          <CheckIcon />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Cancel")}
          onClick={() => setDraft(null)}
        >
          <XIcon />
        </Button>
      </form>
    );
  }
  if (compact) {
    return (
      <li className="group flex h-8 items-center gap-2.5 rounded-md px-2 hover:bg-accent/60">
        <BrainIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm">{text}</span>
        <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <Button
            size="icon-micro"
            variant="ghost-muted"
            disabled={disabled}
            aria-label={gt("Edit")}
            onClick={() => setDraft(text)}
          >
            <PencilIcon />
          </Button>
          <Button
            size="icon-micro"
            variant="ghost-destructive"
            disabled={disabled}
            aria-label={gt("Forget")}
            onClick={onRemove}
          >
            <Trash2Icon />
          </Button>
        </span>
      </li>
    );
  }
  return (
    <li
      className={cn(
        "group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent/60",
        heading && "pt-2",
      )}
    >
      {heading ? null : <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-memory" />}
      <span
        className={cn(
          "min-w-0 flex-1 text-sm [overflow-wrap:anywhere]",
          heading && "font-medium text-muted-foreground text-xs uppercase tracking-wide",
        )}
      >
        {heading ? text.replace(/^#+\s*/, "") : text}
      </span>
      <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          size="icon-micro"
          variant="ghost-muted"
          disabled={disabled}
          aria-label={gt("Edit")}
          onClick={() => setDraft(heading ? text.replace(/^#+\s*/, "") : text)}
        >
          <PencilIcon />
        </Button>
        <Button
          size="icon-micro"
          variant="ghost-destructive"
          disabled={disabled}
          aria-label={gt("Forget")}
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </span>
    </li>
  );
}

/** Everything saved to a project's memory, one row per line, with edit, forget and add. */
export function ProjectMemoryList({ state }: { readonly state: ProjectMemoryState }) {
  const gt = useGT();
  const [adding, setAdding] = useState("");
  const [asText, setAsText] = useState<string | null>(null);
  const lines = state.memory.split("\n");
  const rows = lines.flatMap((line, index) => (line.trim() === "" ? [] : [{ line, index }]));

  if (asText !== null) {
    return (
      <div className="grid gap-2">
        <VoiceTextarea
          ownerKey="project-memory-text"
          rows={8}
          value={asText}
          placeholder={gt("Empty so far.")}
          onValueChange={setAsText}
        />
        <div className="flex justify-end gap-1.5">
          <Button size="xs" variant="ghost" onClick={() => setAsText(null)}>
            <T>Cancel</T>
          </Button>
          <Button
            size="xs"
            disabled={state.saving}
            onClick={async () => {
              if (await state.replace(asText)) setAsText(null);
            }}
          >
            <T>Save</T>
          </Button>
        </div>
      </div>
    );
  }

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (adding.trim() === "") return;
    if (await state.append(adding)) setAdding("");
  };

  return (
    <div className="grid gap-2">
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-3 text-center text-muted-foreground text-xs">
          {state.loaded ? (
            <T>Nothing saved yet. Agents suggest decisions as they come up in chat.</T>
          ) : (
            <T>Loading…</T>
          )}
        </p>
      ) : (
        <ul className="-mx-2 grid">
          {rows.map(({ line, index }) => (
            <MemoryRow
              key={`${index}:${line}`}
              line={line}
              disabled={state.saving}
              onSave={(text) => void state.replace(withLine(state.memory, index, text))}
              onRemove={() => void state.replace(withoutLine(state.memory, index))}
            />
          ))}
        </ul>
      )}
      <form className="flex items-center gap-1.5" onSubmit={add}>
        <Input
          size="sm"
          value={adding}
          placeholder={gt("Remember something…")}
          aria-label={gt("New memory")}
          onChange={(event) => setAdding(event.target.value)}
        />
        <Button
          type="submit"
          size="icon-xs"
          variant="outline"
          disabled={state.saving || adding.trim() === ""}
          aria-label={gt("Add to memory")}
        >
          <PlusIcon />
        </Button>
      </form>
      <Button
        size="xs"
        variant="ghost-muted"
        className="justify-self-start"
        onClick={() => setAsText(state.memory)}
      >
        <T>Edit as text</T>
      </Button>
    </div>
  );
}

/** An agent's memory_suggest call: the line, and Save, Edit or Dismiss for the user. */
export function VznMemorySuggestionCard({
  id,
  threadRef,
  line,
  reason,
}: {
  readonly id: string;
  readonly threadRef: ScopedThreadRef;
  readonly line: string;
  readonly reason: string | null;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const memory = useProjectMemory(threadRef.environmentId, shell?.projectId ?? null);
  const choice = useMemorySuggestionChoice(id);
  const [draft, setDraft] = useState<string | null>(null);
  const savedLine = choice !== null && "saved" in choice ? choice.saved : line;
  const saved = memory.loaded && hasMemoryLine(memory.memory, savedLine);
  const dismissed = !saved && choice !== null && "dismissed" in choice;

  const save = async (text: string) => {
    if (!(await memory.append(text))) return;
    setMemorySuggestionChoice(id, { saved: text.trim() });
    setDraft(null);
  };
  const undo = () => {
    const kept = memory.memory
      .split("\n")
      .filter((existing) => !hasMemoryLine(existing, savedLine))
      .join("\n");
    void memory.replace(kept);
    setMemorySuggestionChoice(id, null);
  };
  const openMemory = () => useRightPanelStore.getState().open(threadRef, "project-context");

  if (dismissed) {
    return (
      <div className="my-1 flex min-w-0 items-center gap-2 px-1 text-muted-foreground text-xs">
        <BrainIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          <T>Not saved:</T> {line}
        </span>
        <Button
          size="micro"
          variant="ghost-muted"
          onClick={() => setMemorySuggestionChoice(id, null)}
        >
          <T>Show</T>
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "my-1.5 overflow-hidden rounded-xl border bg-card text-card-foreground",
        !saved && "border-memory/30",
      )}
      data-memory-suggestion
    >
      <div className="flex items-start gap-3 px-3 py-2.5">
        <ToastVisual kind="memory" />
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-sm">
              {saved ? <T>Saved to memory</T> : <T>Remember this?</T>}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-xs",
                saved ? "bg-success/10 text-success" : "bg-memory/10 text-memory",
              )}
            >
              <span className="size-1.5 rounded-full bg-current" />
              {saved ? gt("Saved") : gt("Suggested")}
            </span>
          </div>
          {draft === null ? (
            <p className="text-sm [overflow-wrap:anywhere]">{savedLine}</p>
          ) : (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim() !== "") void save(draft);
              }}
            >
              <Input
                size="sm"
                autoFocus
                value={draft}
                aria-label={gt("Memory line")}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setDraft(null);
                }}
              />
            </form>
          )}
          {reason && draft === null ? (
            <p className="text-muted-foreground text-xs">{reason}</p>
          ) : null}
          {saved ? (
            <p className="text-muted-foreground text-xs">
              <T>Every new thread in this project reads it.</T>
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {saved ? (
            <>
              <Button size="xs" variant="ghost" onClick={openMemory}>
                <BookOpenIcon />
                <T>Memory</T>
              </Button>
              <Button size="xs" variant="ghost-muted" disabled={memory.saving} onClick={undo}>
                <Undo2Icon />
                <T>Undo</T>
              </Button>
            </>
          ) : draft !== null ? (
            <>
              <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                size="xs"
                disabled={memory.saving || draft.trim() === "" || shell === null}
                onClick={() => void save(draft)}
              >
                <T>Save</T>
              </Button>
            </>
          ) : (
            <>
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => setMemorySuggestionChoice(id, { dismissed: true })}
              >
                <T>Dismiss</T>
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setDraft(line)}>
                <PencilIcon />
                <T>Edit</T>
              </Button>
              <Button
                size="xs"
                disabled={memory.saving || shell === null}
                onClick={() => void save(line)}
              >
                <CheckIcon />
                <T>Save</T>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
