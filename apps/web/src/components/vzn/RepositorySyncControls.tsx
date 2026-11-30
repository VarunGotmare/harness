import type { EnvironmentId, ProjectId, WorkspaceFolder } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, GitBranchIcon } from "lucide-react";
import { useState } from "react";

import { filesystemEnvironment } from "../../state/filesystem";
import { vcsEnvironment } from "../../state/vcs";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";

const BRANCH_LIMIT = 100;

/** The branch a tracked repository is on, and when it last heard from GitHub. */
export function RepositorySyncLabel({ folder }: { readonly folder: WorkspaceFolder }) {
  const branch = folder.branch ?? folder.currentBranch;
  const synced = folder.syncedAt === undefined ? null : formatRelativeTimeLabel(folder.syncedAt);
  return (
    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
      {branch ?? <T>Repo</T>}
      {synced ? (
        <>
          {" · "}
          <T>
            synced <Var>{synced}</Var>
          </T>
        </>
      ) : folder.autoSync ? (
        <>
          {" · "}
          <T>not synced yet</T>
        </>
      ) : null}
    </span>
  );
}

/**
 * Sync now, and the remote branch the repository follows. Following a branch keeps the checkout
 * on it: VZN fetches before turns and fast-forwards while nothing local would be lost.
 */
export function RepositorySyncActions({
  environmentId,
  projectId,
  folder,
  disabled,
  onFollow,
  onSynced,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly folder: WorkspaceFolder;
  readonly disabled: boolean;
  /** Saves the branch to follow; undefined follows whatever is checked out. */
  readonly onFollow: (branch: string | undefined) => Promise<boolean>;
  readonly onSynced: () => void;
}) {
  const gt = useGT();
  const [syncing, setSyncing] = useState(false);
  const [branches, setBranches] = useState<ReadonlyArray<string> | null>(null);
  const syncFolder = useAtomCommand(filesystemEnvironment.syncFolder, { reportFailure: false });
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });

  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    const result = await syncFolder({ environmentId, input: { projectId, path: folder.path } });
    setSyncing(false);
    onSynced();
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt("Could not sync {name}", { name: folder.name }),
      });
      return;
    }
    const { status, detail, currentBranch } = result.value;
    const branch = currentBranch ?? folder.name;
    if (status === "failed") {
      toastManager.add({
        type: "error",
        title: gt("Could not sync {name}", { name: folder.name }),
        ...(detail ? { description: detail } : {}),
      });
    } else if (status === "kept") {
      toastManager.add({
        type: "warning",
        title: gt("Fetched {name}, but left it as it was", { name: folder.name }),
        ...(detail ? { description: detail } : {}),
      });
    } else {
      toastManager.add({
        type: "success",
        title:
          status === "updated"
            ? gt("{name} is now up to date with {branch}", { name: folder.name, branch })
            : gt("{name} was already up to date", { name: folder.name }),
      });
    }
  };

  const loadBranches = async () => {
    const result = await readRefs({
      environmentId,
      input: { cwd: folder.path, refKind: "all", limit: BRANCH_LIMIT },
    });
    if (result._tag === "Failure") return setBranches([]);
    // A remote branch that is also checked out lists once, as the local branch tracking it.
    const names = result.value.refs.flatMap((ref) => {
      if (ref.isRemote)
        return ref.remoteName === "origin" ? [ref.name.replace(/^origin\//, "")] : [];
      return ref.upstreamRef?.startsWith("refs/remotes/origin/") ? [ref.upstreamRef.slice(20)] : [];
    });
    setBranches([...new Set(names)].filter((name) => name !== "HEAD").toSorted());
  };

  const follow = async (branch: string | undefined) => {
    if (!(await onFollow(branch))) return;
    // Following a new branch switches the checkout to it right away.
    if (branch !== undefined) await sync();
  };

  return (
    <>
      <Menu
        onOpenChange={(open) => {
          if (open && branches === null) void loadBranches();
        }}
      >
        <MenuTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              disabled={disabled}
              aria-label={gt("Branch {name} follows", { name: folder.name })}
            />
          }
        >
          <GitBranchIcon />
        </MenuTrigger>
        <MenuPopup align="end" className="max-h-80">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Keep in sync with</T>
            </MenuGroupLabel>
            <MenuItem onClick={() => void follow(undefined)}>
              <span className="flex-1">
                <T>The checked-out branch</T>
              </span>
              {folder.branch === undefined ? <CheckIcon className="size-3.5" /> : null}
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          {branches === null ? (
            <MenuItem disabled>
              <T>Loading branches…</T>
            </MenuItem>
          ) : branches.length === 0 ? (
            <MenuItem disabled>
              <T>No branches on GitHub yet</T>
            </MenuItem>
          ) : (
            branches.map((branch) => (
              <MenuItem key={branch} onClick={() => void follow(branch)}>
                <span className="min-w-0 flex-1 truncate">{branch}</span>
                {folder.branch === branch ? <CheckIcon className="size-3.5" /> : null}
              </MenuItem>
            ))
          )}
        </MenuPopup>
      </Menu>
      <Button
        size="icon-micro"
        variant="ghost-muted"
        disabled={disabled || syncing}
        aria-label={gt("Sync {name} with GitHub", { name: folder.name })}
        title={gt("Sync with GitHub")}
        onClick={() => void sync()}
      >
        <RefreshIcon refreshing={syncing} />
      </Button>
    </>
  );
}
