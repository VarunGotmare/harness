import {
  appendMemoryLine,
  editMemoryLine,
  hasMemoryLine,
  memoryLineText,
  type ClaudeProjectMemoryUpdateInput,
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
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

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

/** One line of memory.md, and where it was when it was read. */
export interface MemoryEntry {
  readonly line: string;
  readonly index: number;
}

/** What the Memory settings have open for editing. */
export type MemoryEditorState =
  | ({ readonly kind: "line"; readonly text: string } & MemoryEntry)
  | { readonly kind: "text"; readonly base: string; readonly text: string };

const isHeading = (line: string) => line.trimStart().startsWith("#");

/** A line as the editor shows it: without its list marker or heading marks. */
const entryText = (line: string) => memoryLineText(line).replace(/^#+\s*/, "");

export const memoryLineEditor = (entry: MemoryEntry): MemoryEditorState => ({
  kind: "line",
  ...entry,
  text: entryText(entry.line),
});

export const isMemoryEditorDirty = (editor: MemoryEditorState | null) =>
  editor !== null &&
  (editor.kind === "line"
    ? editor.text.trim() !== entryText(editor.line)
    : editor.text !== editor.base);

const scrollIntoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

/** A project's memory.md with the edits the memory panel and the chat's Save cards make. */
export function useProjectMemory(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const gt = useGT();
  const notes = useEnvironmentQuery(
    projectId === null ? null : claudeProjectNotes({ environmentId, input: { projectId } }),
  );
  const update = useAtomCommand(claudeProjectMemoryUpdate);
  const [saving, setSaving] = useState(false);
  const run = async (edit: ClaudeProjectMemoryUpdateInput["edit"]) => {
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
    /** Refused when memory.md no longer reads `expected`. */
    replace: (memory: string, expected: string) => run({ kind: "replace", memory, expected }),
    /** Refused when memory.md no longer has the line. */
    editLine: (entry: MemoryEntry, text: string) => run({ kind: "line", ...entry, text }),
    forgetLine: (entry: MemoryEntry) => run({ kind: "line", ...entry, text: null }),
  };
}

type ProjectMemoryState = ReturnType<typeof useProjectMemory>;

/** The row's Edit and Forget, shown on hover, on focus, on touch and while the row is selected. */
function RowActions({
  disabled,
  visible,
  onEdit,
  onForget,
}: {
  readonly disabled: boolean;
  readonly visible?: boolean;
  readonly onEdit: () => void;
  readonly onForget: () => void;
}) {
  const gt = useGT();
  return (
    <span
      className={cn(
        "flex shrink-0 gap-0.5 transition-opacity",
        !visible &&
          "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      <Button
        size="icon-micro"
        variant="ghost-muted"
        disabled={disabled}
        aria-label={gt("Edit")}
        data-memory-edit
        onClick={onEdit}
      >
        <PencilIcon />
      </Button>
      <Button
        size="icon-micro"
        variant="ghost-destructive"
        disabled={disabled}
        aria-label={gt("Forget")}
        onClick={onForget}
      >
        <Trash2Icon />
      </Button>
    </span>
  );
}

/** One memory in the Context panel's list. The settings show all of it. */
export function MemoryRow({
  line,
  disabled,
  onOpen,
  onEdit,
  onForget,
}: {
  readonly line: string;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onEdit: () => void;
  readonly onForget: () => void;
}) {
  return (
    <li className="group flex h-8 items-center gap-2.5 rounded-md pe-2 hover:bg-accent/60">
      <button
        type="button"
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md ps-2 text-start text-sm"
        onClick={onOpen}
      >
        <BrainIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{memoryLineText(line)}</span>
      </button>
      <RowActions disabled={disabled} onEdit={onEdit} onForget={onForget} />
    </li>
  );
}

function ConflictNote({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-md bg-warning/10 px-2.5 py-1.5 text-warning-foreground text-xs"
    >
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

/** The open memory as a full-size text field. A line that changed underneath is never overwritten. */
function MemoryEditor({
  state,
  editor,
  onChange,
  onClose,
  onCancel,
}: {
  readonly state: ProjectMemoryState;
  readonly editor: MemoryEditorState;
  readonly onChange: (editor: MemoryEditorState) => void;
  readonly onClose: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const conflict =
    editor.kind === "line"
      ? editMemoryLine(state.memory, { ...editor, text: "-" }) === null
      : state.memory !== editor.base;
  const empty = editor.kind === "line" && editor.text.trim() === "";
  const save = async (text: string) => {
    if (state.saving || conflict || (editor.kind === "line" && text.trim() === "")) return;
    if (!isMemoryEditorDirty({ ...editor, text })) return onClose();
    const saved =
      editor.kind === "line"
        ? await state.editLine({ line: editor.line, index: editor.index }, text)
        : await state.replace(text, editor.base);
    if (saved) onClose();
  };
  return (
    <div ref={scrollIntoView} className="grid scroll-my-4 gap-2" data-memory-editor>
      {/* One line of the file can be a long paragraph, so it gets the room to be read whole. */}
      <VoiceTextarea
        ownerKey={editor.kind === "line" ? "project-memory-line" : "project-memory-text"}
        autoFocus
        rows={editor.kind === "line" ? 6 : 10}
        className="[&_textarea]:max-h-[45vh]"
        aria-label={editor.kind === "line" ? gt("Memory line") : gt("Project memory")}
        value={editor.text}
        placeholder={gt("Empty so far.")}
        onFocus={(event) => {
          const end = event.currentTarget.value.length;
          event.currentTarget.setSelectionRange(end, end);
        }}
        onValueChange={(text) => onChange({ ...editor, text })}
        onSend={(text) => void save(text)}
      />
      {conflict ? (
        editor.kind === "line" ? (
          <ConflictNote
            action={
              <Button
                size="xs"
                variant="outline"
                disabled={state.saving || empty}
                onClick={async () => {
                  const next = appendMemoryLine(state.memory, editor.text);
                  if (await state.replace(next, state.memory)) onClose();
                }}
              >
                <T>Save as new</T>
              </Button>
            }
          >
            <T>This memory was changed or removed while you were editing.</T>
          </ConflictNote>
        ) : (
          <ConflictNote
            action={
              <Button
                size="xs"
                variant="outline"
                onClick={() => onChange({ kind: "text", base: state.memory, text: state.memory })}
              >
                <T>Load the latest</T>
              </Button>
            }
          >
            <T>The memory changed while you were editing. Copy your text before loading it.</T>
          </ConflictNote>
        )
      ) : null}
      <div className="flex items-center gap-1.5">
        {editor.kind === "line" ? (
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={state.saving || conflict}
            onClick={async () => {
              if (await state.forgetLine({ line: editor.line, index: editor.index })) onClose();
            }}
          >
            <T>Forget</T>
          </Button>
        ) : null}
        <span className="flex-1" />
        <Button size="xs" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button
          size="xs"
          disabled={state.saving || conflict || empty}
          onClick={() => void save(editor.text)}
        >
          <T>Save</T>
        </Button>
      </div>
    </div>
  );
}

/**
 * Everything saved to a project's memory, one row per line, with edit, forget and add. The open
 * editor belongs to the settings dialog, which keeps it across tabs and asks before dropping it.
 */
export function ProjectMemoryList({
  state,
  editor,
  selected,
  adding,
  onAddingChange,
  onEditorChange,
  onEditorOpen,
  onEditorClose,
  onEditorCancel,
}: {
  readonly state: ProjectMemoryState;
  readonly editor: MemoryEditorState | null;
  /** The entry the dialog opened on, shown whole and marked. */
  readonly selected: MemoryEntry | null;
  /** The new line being typed, kept by the dialog like the editor. */
  readonly adding: string;
  readonly onAddingChange: (text: string) => void;
  readonly onEditorChange: (editor: MemoryEditorState) => void;
  readonly onEditorOpen: (editor: MemoryEditorState) => void;
  readonly onEditorClose: () => void;
  readonly onEditorCancel: () => void;
}) {
  const gt = useGT();
  const lines = state.memory.split("\n");
  const rows = lines.flatMap((line, index) => (line.trim() === "" ? [] : [{ line, index }]));
  const editing =
    editor === null ? null : (
      <MemoryEditor
        key={editor.kind === "line" ? editor.index : "text"}
        state={state}
        editor={editor}
        onChange={onEditorChange}
        onClose={onEditorClose}
        onCancel={onEditorCancel}
      />
    );
  if (editor?.kind === "text") return editing;

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (adding.trim() === "") return;
    if (await state.append(adding)) onAddingChange("");
  };
  // Where the edited line is now; a line that is gone keeps its editor above the list.
  const editedAt =
    editor === null
      ? -1
      : lines[editor.index] === editor.line
        ? editor.index
        : lines.indexOf(editor.line);

  return (
    <div className="grid gap-2">
      {editor !== null && editedAt === -1 ? editing : null}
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
          {rows.map(({ line, index }) => {
            if (index === editedAt) {
              return (
                <li key={index} className="px-2 py-1.5">
                  {editing}
                </li>
              );
            }
            const heading = isHeading(line);
            const marked = selected?.index === index && selected.line === line;
            return (
              <li
                key={index}
                ref={marked ? scrollIntoView : undefined}
                data-memory-selected={marked || undefined}
                className={cn(
                  "group flex scroll-my-4 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent/60",
                  heading && "pt-2",
                  marked && "bg-accent/60 ring-1 ring-memory/40",
                )}
              >
                {heading ? null : (
                  <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-memory" />
                )}
                <span
                  className={cn(
                    "min-w-0 flex-1 text-sm [overflow-wrap:anywhere]",
                    heading && "font-medium text-muted-foreground text-xs uppercase tracking-wide",
                  )}
                >
                  {heading ? entryText(line) : memoryLineText(line)}
                </span>
                <RowActions
                  disabled={state.saving}
                  visible={marked}
                  onEdit={() => onEditorOpen(memoryLineEditor({ line, index }))}
                  onForget={() => void state.forgetLine({ line, index })}
                />
              </li>
            );
          })}
        </ul>
      )}
      <form className="flex items-center gap-1.5" onSubmit={add}>
        <Input
          size="sm"
          value={adding}
          placeholder={gt("Remember something…")}
          aria-label={gt("New memory")}
          onChange={(event) => onAddingChange(event.target.value)}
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
        onClick={() => onEditorOpen({ kind: "text", base: state.memory, text: state.memory })}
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
    void memory.replace(kept, memory.memory);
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
