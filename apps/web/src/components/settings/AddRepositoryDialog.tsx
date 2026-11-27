import {
  SourceControlProviderKind,
  type EnvironmentId,
  type ProjectTrackedFolder,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { GitBranchIcon, LockIcon } from "lucide-react";
import { useId, useState } from "react";

import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

/** Picked repositories clone here, like Claude Code on the web: no folder prompt. */
const MANAGED_REPOSITORIES_ROOT = "~/.vzn/repos";
const PICKER_LIMIT = 50;
const GITHUB = SourceControlProviderKind.make("github");

const repositoryNameFromUrl = (url: string) =>
  /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] ?? null;

/** Adds a GitHub repository to a project: reuses a clone VZN already has, or clones one. */
export function AddRepositoryDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly busy: boolean;
  readonly onAdd: (folder: ProjectTrackedFolder) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [cloning, setCloning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const projects = useProjects();
  const clone = useAtomCommand(sourceControlEnvironment.cloneRepository, { reportFailure: false });
  const listing = useEnvironmentQuery(
    sourceControlEnvironment.repositories({
      environmentId: props.environmentId,
      input: { provider: GITHUB },
    }),
  );
  const needle = query.trim().toLowerCase();
  const repositories = (listing.data ?? [])
    .filter((repository) => repository.nameWithOwner.toLowerCase().includes(needle))
    .slice(0, PICKER_LIMIT);
  const pastedName = repositoryNameFromUrl(query);
  const pastedUrl = /^(https:\/\/|git@)/.test(query.trim()) ? query.trim() : null;

  const add = async (target: { readonly nameWithOwner: string; readonly remoteUrl: string }) => {
    if (cloning !== null || props.busy) return;
    setError(null);
    const name = target.nameWithOwner.split("/").at(-1) ?? target.nameWithOwner;
    const webUrl = `https://github.com/${target.nameWithOwner}`.toLowerCase();
    const existing = projects.find(
      (project) =>
        project.environmentId === props.environmentId &&
        project.repositoryIdentity?.webUrl?.toLowerCase() === webUrl,
    );
    if (existing) {
      if (await props.onAdd({ path: existing.workspaceRoot, name })) props.onClose();
      return;
    }
    setCloning(target.nameWithOwner);
    const result = await clone({
      environmentId: props.environmentId,
      input: {
        remoteUrl: target.remoteUrl,
        destinationPath: `${MANAGED_REPOSITORIES_ROOT}/${target.nameWithOwner}`,
      },
    });
    setCloning(null);
    if (result._tag === "Failure") {
      setError(gt("Could not clone {name}. Check that you can access it on GitHub.", { name }));
      return;
    }
    if (await props.onAdd({ path: result.value.cwd, name })) props.onClose();
  };

  const busy = cloning !== null || props.busy;
  const rowClassName =
    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && cloning === null) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Add repository</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Agents in this project can read, edit and run commands in it. VZN clones it for you.
            </T>
          </DialogDescription>
          <div className="flex flex-col gap-2 pt-1">
            <Label htmlFor={inputId}>
              <T>Repository</T>
            </Label>
            <Input
              id={inputId}
              autoComplete="off"
              spellCheck={false}
              placeholder={gt("Search your GitHub repositories or paste a URL")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="-mx-2 flex min-h-40 flex-col">
            {pastedUrl && pastedName ? (
              <button
                type="button"
                className={rowClassName}
                disabled={busy}
                onClick={() => void add({ nameWithOwner: pastedName, remoteUrl: pastedUrl })}
              >
                <GitBranchIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{pastedName}</span>
              </button>
            ) : null}
            {repositories.map((repository) => (
              <button
                key={repository.nameWithOwner}
                type="button"
                className={rowClassName}
                disabled={busy}
                onClick={() =>
                  void add({ nameWithOwner: repository.nameWithOwner, remoteUrl: repository.url })
                }
              >
                <GitBranchIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{repository.nameWithOwner}</span>
                {cloning === repository.nameWithOwner ? (
                  <span className="text-muted-foreground text-xs">
                    <T>Cloning…</T>
                  </span>
                ) : repository.isPrivate ? (
                  <LockIcon className="size-3.5 shrink-0 text-muted-foreground" />
                ) : null}
              </button>
            ))}
            {listing.isPending && listing.data === null ? (
              <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
                <T>Loading your repositories…</T>
              </p>
            ) : listing.error ? (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">
                <T>
                  Sign in to GitHub in Settings to list your repositories, or paste a repository
                  URL.
                </T>
              </p>
            ) : repositories.length === 0 && !pastedUrl ? (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">
                <T>No repositories match.</T>
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="px-2 py-1.5 text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={cloning !== null}
            onClick={props.onClose}
          >
            <T>Cancel</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
