import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { FolderPlusIcon } from "lucide-react";
import { useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { ProjectRepositoriesSettings } from "../settings/ProjectRepositoriesSettings";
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
import { toastManager } from "../ui/toast";

/**
 * Adds folders and repositories a chat works across. They join the chat's project, and every
 * turn is granted them (Claude Code's add-dir). A No project chat becomes its own project first,
 * because the shared No project folder belongs to every such chat.
 */
export function VznChatFolders({
  environmentId,
  projectId,
  threadId,
  isScratch,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly isScratch: boolean;
}) {
  const gt = useGT();
  const groups = useSettingsProjectGroups();
  const { turnThreadIntoProject } = useThreadActions();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const member = groups
    .flatMap((group) => group.memberProjects)
    .find((candidate) => candidate.environmentId === environmentId && candidate.id === projectId);

  const start = async () => {
    if (!isScratch) {
      setOpen(true);
      return;
    }
    setBusy(true);
    const result = await turnThreadIntoProject(scopeThreadRef(environmentId, threadId));
    setBusy(false);
    if (result._tag !== "Success") {
      toastManager.add({ type: "error", title: gt("This chat could not become a project") });
      return;
    }
    setOpen(true);
  };

  return (
    <div className="px-3 py-2">
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void start()}>
        <FolderPlusIcon />
        <T>Add folder or repo</T>
      </Button>
      <Dialog open={open && member !== undefined && !isScratch} onOpenChange={setOpen}>
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              <T>Folders and repos</T>
            </DialogTitle>
            <DialogDescription>
              <T>This chat can read, edit and run commands in every folder listed here.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {member ? <ProjectRepositoriesSettings members={[member]} /> : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
