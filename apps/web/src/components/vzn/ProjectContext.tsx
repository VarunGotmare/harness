import type {
  ClaudeProjectInstructionsResult,
  ClaudeProjectNotes,
  EnvironmentId,
  ProjectEntry,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  BookOpenIcon,
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  FolderSymlinkIcon,
  GitBranchIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import {
  claudeProjectInstructions,
  claudeProjectNotes,
  claudeProjectNotesSave,
} from "../../state/claudeAgents";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { getEnvironmentBrowsePlatform } from "../CommandPalette.logic";
import { AddRepositoryDialog } from "../settings/AddRepositoryDialog";
import { AddTrackedFolderDialog, useProjectFolders } from "../settings/ProjectRepositoriesSettings";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { type MemoryEntry, MemoryRow, useProjectMemory } from "./ProjectMemory";
import { EMPTY_NOTES, ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { RepositorySyncActions, RepositorySyncLabel } from "./RepositorySyncControls";
import { VoiceTextarea } from "./VoiceTextarea";
import { isOsJunk } from "../files/osJunk";
import {
  ListCutShort,
  SpaceArtifactRows,
  spaceFilePath,
  useSpaceOutputsForThread,
} from "./SpaceArtifactsStrip";

const MEMORY_PREVIEW = 5;
const FOLDER_PREVIEW = 40;

const ROW =
  "group flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm hover:bg-accent/60";

const REVEAL =
  "me-1 flex opacity-0 transition-opacity group-focus-within/section:opacity-100 group-hover/section:opacity-100 has-[[data-popup-open]]:opacity-100";

const matches = (text: string, query: string) =>
  query === "" || text.toLowerCase().includes(query.toLowerCase());

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : null;
};

/** A folder's own entries: a listing can hold deeper paths too. */
/** @public */
export const childrenOf = (entries: ReadonlyArray<ProjectEntry>, directoryPath: string) =>
  entries
    .filter(
      (entry) =>
        !entry.ignored &&
        !isOsJunk(entry.path) &&
        entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))) === directoryPath,
    )
    .sort((a, b) =>
      a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === "directory" ? -1 : 1,
    );

/** One collapsible group of the Context panel, so every section reads the same. */
function ContextSection({
  title,
  count,
  action,
  children,
}: {
  readonly title: ReactNode;
  readonly count: number;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="grid grid-cols-1">
      <div className="group/section flex h-8 items-center rounded-md hover:bg-accent/40">
        <button
          type="button"
          aria-expanded={open}
          className="flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-start text-sm"
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDownIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              !open && "-rotate-90",
            )}
          />
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground tabular-nums">
            <Var>{count}</Var>
          </span>
        </button>
        {action}
      </div>
      {open ? <div className="grid grid-cols-1 pl-4">{children}</div> : null}
    </section>
  );
}

function Empty({ children }: { readonly children: ReactNode }) {
  return <p className="px-2 py-1.5 text-muted-foreground text-xs">{children}</p>;
}

/** The text VZN adds to the Space's threads, to read. */
function VznRulesDialog({
  sections,
  onClose,
}: {
  readonly sections: ClaudeProjectInstructionsResult["sections"];
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const titles: Record<string, string> = {
    crew: gt("Your crew"),
    space: gt("Space main chat"),
    lead: gt("Lead replies and cards"),
    mods: gt("Mods"),
    artifacts: gt("Artifacts"),
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>VZN rules</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              VZN adds this text to Claude threads here, with the Space's instructions, goal and
              memory. An agent's own prompt and short notes about its tools come on top.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {sections.map((section) => (
            <section key={section.key} className="grid gap-1.5">
              <h3 className="flex items-baseline gap-2 font-medium text-sm">
                {titles[section.key] ?? section.title}
                {section.mainChatOnly ? (
                  <span className="font-normal text-muted-foreground text-xs">
                    <T>Main chat and lead agents only</T>
                  </span>
                ) : null}
              </h3>
              <p className="whitespace-pre-wrap text-muted-foreground text-sm [overflow-wrap:anywhere]">
                {section.text}
              </p>
            </section>
          ))}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function InstructionsSection({
  environmentId,
  projectId,
  query,
  editing,
  onEditingChange,
  hasLinkedFolders,
  onOpenSettings,
  threadRef,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly query: string;
  readonly hasLinkedFolders: boolean;
  readonly onOpenSettings: () => void;
  readonly threadRef: ScopedThreadRef | null;
  readonly editing: boolean;
  readonly onEditingChange: (editing: boolean) => void;
}) {
  const gt = useGT();
  const notes = useEnvironmentQuery(claudeProjectNotes({ environmentId, input: { projectId } }));
  const save = useAtomCommand(claudeProjectNotesSave);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const memory = useProjectMemory(environmentId, projectId);
  const saved: ClaudeProjectNotes = { ...EMPTY_NOTES, ...notes.data, memory: memory.memory };
  const instructions = saved.instructions.trim();
  const goal = saved.goal.trim();
  const loaded = useEnvironmentQuery(
    claudeProjectInstructions({ environmentId, input: { projectId } }),
  ).data;
  const [rulesOpen, setRulesOpen] = useState(false);
  const sections = loaded?.sections ?? [];
  const files = loaded?.files ?? [];
  const label = gt("Instructions");
  const rulesLabel = gt("VZN rules");
  const show = {
    own: editing || matches(`${label} ${instructions}`, query),
    goal: goal !== "" && matches(`${gt("Goal")} ${goal}`, query),
    rules: sections.length > 0 && matches(`${label} ${rulesLabel}`, query),
    files: files.filter((file) => matches(file.relativePath ?? file.path, query)),
  };
  if (!show.own && !show.goal && !show.rules && show.files.length === 0) return null;
  const count =
    (instructions === "" ? 0 : 1) +
    (goal === "" ? 0 : 1) +
    (sections.length === 0 ? 0 : 1) +
    files.length;

  const close = () => {
    setDraft(null);
    onEditingChange(false);
  };
  const submit = async () => {
    if (draft === null) return close();
    setSaving(true);
    const result = await save({
      environmentId,
      input: { projectId, ...saved, instructions: draft, keepMemory: true },
    });
    setSaving(false);
    notes.refresh();
    if (result._tag === "Success") close();
    else toastManager.add({ type: "error", title: gt("Could not save the instructions") });
  };

  return (
    <ContextSection title={<T>Instructions</T>} count={count}>
      {editing ? (
        <div className="grid gap-2 px-2 py-1.5">
          <p className="text-muted-foreground text-xs">
            <T>Like a CLAUDE.md: every new thread in this Space reads and follows these.</T>
          </p>
          <VoiceTextarea
            ownerKey="space-context-instructions"
            rows={6}
            value={draft ?? saved.instructions}
            placeholder={gt(
              "For example: use pnpm, keep PRs small, never touch the billing folder.",
            )}
            onValueChange={setDraft}
          />
          <div className="flex justify-end gap-1.5">
            <Button size="xs" variant="ghost" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button size="xs" disabled={saving} onClick={() => void submit()}>
              <T>Save</T>
            </Button>
          </div>
        </div>
      ) : show.own ? (
        <button type="button" className={ROW} onClick={() => onEditingChange(true)}>
          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0">
            <T>Space instructions</T>
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {instructions === "" ? <T>None yet</T> : instructions.split("\n")[0]}
          </span>
        </button>
      ) : null}
      {show.goal ? (
        <button type="button" className={ROW} onClick={onOpenSettings}>
          <TargetIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0">
            <T>Goal</T>
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {goal.split("\n")[0]}
          </span>
        </button>
      ) : null}
      {show.files.map((file) => {
        const name = file.relativePath ?? file.path;
        return (
          <button
            key={file.path}
            type="button"
            className={cn(ROW, threadRef === null && "cursor-default")}
            onClick={() => {
              if (threadRef === null) return;
              useRightPanelStore
                .getState()
                .openFile(
                  threadRef,
                  file.relativePath === null
                    ? file.path
                    : spaceFilePath(threadRef, file.relativePath),
                );
            }}
          >
            <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </button>
        );
      })}
      {show.rules ? (
        <button type="button" className={ROW} onClick={() => setRulesOpen(true)}>
          <BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0">{rulesLabel}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            <T>Added to every thread</T>
          </span>
        </button>
      ) : null}
      {loaded?.truncated === true && query === "" ? <ListCutShort /> : null}
      {show.files.length > 0 && query === "" ? (
        <Empty>
          <T>
            Files Claude reads in the Space folder with the default account. A thread in a worktree
            or on another account may read others.
          </T>
        </Empty>
      ) : null}
      {hasLinkedFolders && query === "" && loaded !== null ? (
        <Empty>
          <T>CLAUDE.md and AGENTS.md in linked repos are not read automatically.</T>
        </Empty>
      ) : null}
      {rulesOpen ? (
        <VznRulesDialog sections={sections} onClose={() => setRulesOpen(false)} />
      ) : null}
    </ContextSection>
  );
}

function MemorySection({
  environmentId,
  projectId,
  query,
  adding,
  onAddingChange,
  onOpenEntry,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly query: string;
  readonly adding: boolean;
  readonly onAddingChange: (adding: boolean) => void;
  readonly onOpenEntry: (entry: MemoryEntry & { readonly edit: boolean }) => void;
}) {
  const gt = useGT();
  const state = useProjectMemory(environmentId, projectId);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const rows = state.memory.split("\n").flatMap((line, index) => {
    const text = line.trim();
    return text === "" || text.startsWith("#") ? [] : [{ line, index }];
  });
  const shown = rows.filter((row) => matches(row.line, query));
  if (query !== "" && shown.length === 0) return null;
  const visible = expanded || query !== "" ? shown : shown.slice(0, MEMORY_PREVIEW);
  const hidden = shown.length - visible.length;

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return;
    if (await state.append(draft)) {
      setDraft("");
      onAddingChange(false);
    }
  };

  return (
    <ContextSection
      title={<T>Memory</T>}
      count={rows.length}
      action={
        <span className={REVEAL}>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Remember something")}
            onClick={() => onAddingChange(true)}
          >
            <PlusIcon />
          </Button>
        </span>
      }
    >
      {rows.length === 0 && !adding ? (
        <Empty>
          {state.loaded ? (
            <T>Nothing saved yet. Agents suggest decisions as they come up in chat.</T>
          ) : (
            <T>Loading…</T>
          )}
        </Empty>
      ) : (
        <ul className="grid grid-cols-1">
          {visible.map(({ line, index }) => (
            <MemoryRow
              key={index}
              line={line}
              disabled={state.saving}
              onOpen={() => onOpenEntry({ line, index, edit: false })}
              onEdit={() => onOpenEntry({ line, index, edit: true })}
              onForget={() => void state.forgetLine({ line, index })}
            />
          ))}
        </ul>
      )}
      {hidden > 0 || (expanded && shown.length > MEMORY_PREVIEW && query === "") ? (
        <button
          type="button"
          className={cn(ROW, "text-muted-foreground")}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? (
            <ChevronUpIcon className="size-4 shrink-0" />
          ) : (
            <ChevronDownIcon className="size-4 shrink-0" />
          )}
          {expanded ? (
            <T>Show less</T>
          ) : (
            <T>
              Show <Var>{hidden}</Var> more
            </T>
          )}
        </button>
      ) : null}
      {adding ? (
        <form className="flex items-center gap-1 px-2 py-1" onSubmit={add}>
          <Input
            size="sm"
            autoFocus
            value={draft}
            placeholder={gt("Remember something…")}
            aria-label={gt("New memory")}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onAddingChange(false);
            }}
          />
          <Button
            type="submit"
            size="icon-xs"
            variant="ghost"
            disabled={state.saving || draft.trim() === ""}
            aria-label={gt("Add to memory")}
          >
            <PlusIcon />
          </Button>
        </form>
      ) : null}
    </ContextSection>
  );
}

function EntryRow({
  environmentId,
  cwd,
  entry,
  depth,
  query,
  repo,
  onOpenFile,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly entry: ProjectEntry;
  readonly depth: number;
  readonly query: string;
  readonly repo: boolean;
  readonly onOpenFile: ((path: string) => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const name = baseName(entry.path);
  const indent = { paddingInlineStart: `${0.5 + depth}rem` };
  if (entry.kind === "file") {
    if (!matches(name, query)) return null;
    const extension = extensionOf(name);
    return (
      <button
        type="button"
        className={cn(ROW, onOpenFile === null && "cursor-default")}
        style={indent}
        onClick={() => onOpenFile?.(entry.path)}
      >
        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {extension ? (
          <span className="shrink-0 text-muted-foreground text-xs">{extension}</span>
        ) : null}
      </button>
    );
  }
  if (!open && !matches(name, query)) return null;
  const Icon = repo ? GitBranchIcon : FolderIcon;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        className={cn(ROW, "relative")}
        style={indent}
        onClick={() => setOpen((value) => !value)}
      >
        {/* The chevron hangs in the indent, so folder and file icons line up. */}
        <ChevronRightIcon
          className={cn(
            "absolute size-3.5 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
          style={{ insetInlineStart: `${depth - 0.75}rem` }}
        />
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {repo ? (
          <span className="shrink-0 text-muted-foreground text-xs">
            <T>Repo</T>
          </span>
        ) : null}
      </button>
      {open ? (
        <FolderEntries
          environmentId={environmentId}
          cwd={cwd}
          directoryPath={entry.path}
          depth={depth + 1}
          query=""
          repoPaths={null}
          onOpenFile={onOpenFile}
        />
      ) : null}
    </>
  );
}

function FolderEntries({
  environmentId,
  cwd,
  directoryPath,
  depth,
  query,
  repoPaths,
  onOpenFile,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly directoryPath: string;
  readonly depth: number;
  readonly query: string;
  readonly repoPaths: ReadonlySet<string> | null;
  readonly onOpenFile: ((path: string) => void) | null;
}) {
  const [all, setAll] = useState(false);
  const listing = useEnvironmentQuery(
    projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } }),
  );
  const entries = childrenOf(listing.data?.entries ?? [], directoryPath);
  if (listing.data === null) {
    return listing.error ? (
      <Empty>{listing.error}</Empty>
    ) : (
      <Empty>
        <T>Loading…</T>
      </Empty>
    );
  }
  if (entries.length === 0 && depth > 0) {
    return (
      <p
        className="py-1.5 text-muted-foreground text-xs"
        style={{ paddingInlineStart: `${2 + depth}rem` }}
      >
        <T>Empty</T>
      </p>
    );
  }
  const visible = all || query !== "" ? entries : entries.slice(0, FOLDER_PREVIEW);
  const hidden = entries.length - visible.length;
  return (
    <>
      {visible.map((entry) => (
        <EntryRow
          key={entry.path}
          environmentId={environmentId}
          cwd={cwd}
          entry={entry}
          depth={depth}
          query={query}
          repo={repoPaths?.has(`${cwd.replace(/\/$/, "")}/${entry.path}`) ?? false}
          onOpenFile={onOpenFile}
        />
      ))}
      {hidden > 0 ? (
        <button
          type="button"
          className={cn(ROW, "text-muted-foreground")}
          style={{ paddingInlineStart: `${0.5 + depth}rem` }}
          onClick={() => setAll(true)}
        >
          <ChevronDownIcon className="size-4 shrink-0" />
          <T>
            Show <Var>{hidden}</Var> more
          </T>
        </button>
      ) : null}
    </>
  );
}

function FilesSection({
  member,
  folders,
  query,
  onAdd,
  threadRef,
}: {
  readonly member: SidebarProjectGroupMember;
  readonly folders: ReturnType<typeof useProjectFolders>;
  readonly query: string;
  readonly onAdd: ReactNode;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const root = useEnvironmentQuery(
    folders.access.canReadFiles
      ? projectEnvironment.listEntries({
          environmentId: member.environmentId,
          input: { cwd: member.workspaceRoot, directoryPath: "" },
        })
      : null,
  );
  const rootCount = childrenOf(root.data?.entries ?? [], "").length;
  const linked = folders.folders.filter((folder) => folder.discovered !== true);
  const repoPaths = new Set(
    folders.folders.filter((folder) => folder.state === "git").map((folder) => folder.path),
  );
  const shownLinked = linked.filter((folder) => matches(`${folder.name} ${folder.path}`, query));
  const onOpenFile = threadRef
    ? (path: string) => useRightPanelStore.getState().openFile(threadRef, path)
    : null;

  return (
    <ContextSection title={<T>Files</T>} count={linked.length + rootCount} action={onAdd}>
      {shownLinked.map((folder) => (
        <div key={folder.path} className={ROW}>
          {folder.state === "git" ? (
            <GitBranchIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <FolderSymlinkIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 shrink truncate">{folder.name}</span>
          {folder.state === "git" ? (
            <RepositorySyncLabel folder={{ ...folder, state: "git" }} />
          ) : (
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs",
                folder.state === "missing" ? "text-warning" : "text-muted-foreground",
              )}
            >
              {folder.state === "missing" ? <T>Missing</T> : <T>Linked folder</T>}
            </span>
          )}
          <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-popup-open]]:opacity-100">
            {folder.state === "git" ? (
              <RepositorySyncActions
                environmentId={member.environmentId}
                projectId={member.id}
                folder={{ ...folder, state: "git" }}
                disabled={folders.disabled}
                onFollow={(branch) =>
                  folders.save(
                    {
                      track: {
                        path: folder.path,
                        name: folder.name,
                        ...(branch === undefined ? {} : { branch }),
                      },
                    },
                    gt("Failed to change the branch"),
                  )
                }
                onSynced={() => folders.listQuery.refresh()}
              />
            ) : null}
            <Button
              size="icon-micro"
              variant="ghost-muted"
              disabled={folders.disabled}
              aria-label={gt("Remove {name} from the space", { name: folder.name })}
              onClick={() =>
                void folders.save({ untrack: folder.path }, gt("Failed to remove folder"))
              }
            >
              <XIcon />
            </Button>
          </span>
        </div>
      ))}
      {folders.access.canReadFiles ? (
        <FolderEntries
          environmentId={member.environmentId}
          cwd={member.workspaceRoot}
          directoryPath=""
          depth={0}
          query={query}
          repoPaths={repoPaths}
          onOpenFile={onOpenFile}
        />
      ) : linked.length === 0 ? (
        <Empty>{folders.access.error ?? <T>This connection cannot read files.</T>}</Empty>
      ) : null}
    </ContextSection>
  );
}

function ArtifactsSection({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  // The same source as the Threads tab's strip, so the two never disagree.
  const { outputs, truncated } = useSpaceOutputsForThread(threadRef);
  return (
    <ContextSection title={<T>Artifacts</T>} count={outputs.length}>
      <SpaceArtifactRows outputs={outputs} threadRef={threadRef} limit={8} />
      {truncated ? <ListCutShort /> : null}
    </ContextSection>
  );
}

/** What every thread of the Space works from: instructions, memory, and its folders and repos. */
export function ProjectContext({
  environmentId,
  projectId,
  threadRef = null,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Lets a file open beside the chat. Without it files are listed but not opened. */
  readonly threadRef?: ScopedThreadRef | null;
}) {
  const groups = useSettingsProjectGroups();
  const member = groups
    .flatMap((group) => group.memberProjects)
    .find((candidate) => candidate.environmentId === environmentId && candidate.id === projectId);
  return (
    <ContextBody
      environmentId={environmentId}
      projectId={projectId}
      member={member && !member.isScratch ? member : null}
      threadRef={threadRef}
    />
  );
}

function ContextBody({
  environmentId,
  projectId,
  member,
  threadRef,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly member: SidebarProjectGroupMember | null;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const [query, setQuery] = useState<string | null>(null);
  const [settings, setSettings] = useState<
    "general" | (MemoryEntry & { readonly edit: boolean }) | null
  >(null);
  const [editingInstructions, setEditingInstructions] = useState(false);
  const [addingMemory, setAddingMemory] = useState(false);
  const [dialog, setDialog] = useState<"repo" | "folder" | null>(null);
  const search = query?.trim() ?? "";

  return (
    <div className="grid grid-cols-1 content-start gap-2">
      <div className="flex h-8 items-center gap-1">
        {query === null ? (
          <span className="min-w-0 flex-1 truncate px-2 text-muted-foreground text-sm">
            <T>Read by every thread here</T>
          </span>
        ) : (
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted/50 px-2">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              aria-label={gt("Search context")}
              placeholder={gt("Search context")}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuery(null);
              }}
            />
            <button
              type="button"
              aria-label={gt("Close search")}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => setQuery(null)}
            >
              <XIcon className="size-3.5" />
            </button>
          </label>
        )}
        {query === null ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Search context")}
            onClick={() => setQuery("")}
          >
            <SearchIcon />
          </Button>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Space settings")}
          onClick={() => setSettings("general")}
        >
          <SettingsIcon />
        </Button>
        <AddContextMenu
          canAddFolder={member !== null}
          onInstructions={() => setEditingInstructions(true)}
          onMemory={() => setAddingMemory(true)}
          onRepo={() => setDialog("repo")}
          onFolder={() => setDialog("folder")}
        />
      </div>
      <InstructionsSection
        environmentId={environmentId}
        projectId={projectId}
        query={search}
        editing={editingInstructions}
        onEditingChange={setEditingInstructions}
        hasLinkedFolders={
          member?.trackedFolders?.some((folder) => folder.discovered !== true) ?? false
        }
        onOpenSettings={() => setSettings("general")}
        threadRef={threadRef}
      />
      <MemorySection
        environmentId={environmentId}
        projectId={projectId}
        query={search}
        adding={addingMemory}
        onAddingChange={setAddingMemory}
        onOpenEntry={setSettings}
      />
      {member ? (
        <MemberFiles
          member={member}
          query={search}
          dialog={dialog}
          onDialogChange={setDialog}
          threadRef={threadRef}
        />
      ) : (
        <ContextSection title={<T>Files</T>} count={0}>
          <Empty>
            <T>This chat has no project yet.</T>
          </Empty>
        </ContextSection>
      )}
      {threadRef ? <ArtifactsSection threadRef={threadRef} /> : null}
      {settings !== null ? (
        <ProjectSettingsDialog
          environmentId={environmentId}
          projectId={projectId}
          {...(settings === "general" ? {} : { memoryEntry: settings })}
          onClose={() => setSettings(null)}
        />
      ) : null}
    </div>
  );
}

function AddContextMenu(props: {
  readonly canAddFolder: boolean;
  readonly onInstructions: () => void;
  readonly onMemory: () => void;
  readonly onRepo: () => void;
  readonly onFolder: () => void;
}) {
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost" />}>
        <PlusIcon />
        <T>Add context</T>
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={props.onInstructions}>
          <FileTextIcon />
          <T>Instructions</T>
        </MenuItem>
        <MenuItem onClick={props.onMemory}>
          <BrainIcon />
          <T>Something to remember</T>
        </MenuItem>
        <MenuItem disabled={!props.canAddFolder} onClick={props.onRepo}>
          <GitBranchIcon />
          <T>Repo from GitHub</T>
        </MenuItem>
        <MenuItem disabled={!props.canAddFolder} onClick={props.onFolder}>
          <FolderIcon />
          <T>Folder on this computer</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function MemberFiles({
  member,
  query,
  dialog,
  onDialogChange,
  threadRef,
}: {
  readonly member: SidebarProjectGroupMember;
  readonly query: string;
  readonly dialog: "repo" | "folder" | null;
  readonly onDialogChange: (dialog: "repo" | "folder" | null) => void;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const folders = useProjectFolders(member);
  const close = () => onDialogChange(null);
  return (
    <>
      <FilesSection
        member={member}
        folders={folders}
        query={query}
        threadRef={threadRef}
        onAdd={
          <span className={REVEAL}>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={!folders.canAdd}
                    aria-label={gt("Add files")}
                  />
                }
              >
                <PlusIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => onDialogChange("repo")}>
                  <GitBranchIcon />
                  <T>Repo from GitHub</T>
                </MenuItem>
                <MenuItem onClick={() => onDialogChange("folder")}>
                  <FolderIcon />
                  <T>Folder on this computer</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </span>
        }
      />
      {dialog === "repo" ? (
        <AddRepositoryDialog
          environmentId={member.environmentId}
          busy={folders.isSaving}
          onAdd={(folder) => folders.save({ track: folder }, gt("Failed to add repository"))}
          onClose={close}
        />
      ) : null}
      {dialog === "folder" ? (
        <AddTrackedFolderDialog
          environmentId={member.environmentId}
          workspaceRoot={member.workspaceRoot}
          platform={getEnvironmentBrowsePlatform(
            folders.environment?.serverConfig?.environment.platform.os,
          )}
          canBrowse={folders.access.canReadFiles}
          busy={folders.isSaving || folders.listQuery.isPending}
          onAdd={async (folder) => {
            if (await folders.save({ track: folder }, gt("Failed to add folder"))) close();
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}
