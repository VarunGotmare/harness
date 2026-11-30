import { T, useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AgentFace } from "./AgentFace";
import { openAgentDialog } from "./agentDialogs";
import { PERMISSION_MODES, type PermissionModeId, type VznAgent } from "./agents";
import { setVznPrefs, useVznPrefs, type VznPrefs } from "./vznPrefs";

const MODELS = ["opus", "sonnet", "haiku"] as const;

function Row({
  title,
  description,
  children,
}: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="grid gap-0.5">
        <span className="text-sm">{title}</span>
        <span className="text-muted-foreground text-xs">{description}</span>
      </div>
      {children}
    </div>
  );
}

/** Settings that apply to the whole crew: motion, and what a new agent starts with. */
export function AgentSettingsDialog({
  open,
  onOpenChange,
  agents,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly agents: ReadonlyArray<VznAgent>;
}) {
  const gt = useGT();
  const prefs = useVznPrefs();
  const permissionLabel: Record<PermissionModeId, string> = {
    default: gt("Ask first"),
    acceptEdits: gt("Safe actions"),
    bypassPermissions: gt("Full"),
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Agent settings</T>
          </DialogTitle>
          <DialogDescription>
            <T>How the crew looks and what a new agent starts with.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="divide-y">
            <Row
              title={<T>Reduce motion</T>}
              description={
                <T>
                  Spinners, faces and transitions across VZN hold still, as with your system's
                  reduced motion setting. States still change and stay readable.
                </T>
              }
            >
              <Switch
                checked={prefs.motion === "reduced"}
                onCheckedChange={(reduced) => setVznPrefs({ motion: reduced ? "reduced" : "full" })}
              />
            </Row>
            <Row
              title={<T>Default model</T>}
              description={<T>Used unless an agent sets its own.</T>}
            >
              <ToggleGroup
                aria-label={gt("Default model")}
                variant="segmented"
                value={[prefs.defaultModel]}
                onValueChange={(next) => {
                  const model = MODELS.find((candidate) => candidate === next[0]);
                  if (model) setVznPrefs({ defaultModel: model });
                }}
              >
                {MODELS.map((model) => (
                  <Toggle key={model} value={model}>
                    {model[0]!.toUpperCase() + model.slice(1)}
                  </Toggle>
                ))}
              </ToggleGroup>
            </Row>
            <Row
              title={<T>Default permissions</T>}
              description={<T>Ask first stops before edits and commands.</T>}
            >
              <ToggleGroup
                aria-label={gt("Default permissions")}
                variant="segmented"
                value={[prefs.defaultPermission]}
                onValueChange={(next) => {
                  const mode = PERMISSION_MODES.find((candidate) => candidate === next[0]);
                  if (mode) setVznPrefs({ defaultPermission: mode } satisfies Partial<VznPrefs>);
                }}
              >
                {PERMISSION_MODES.map((mode) => (
                  <Toggle key={mode} value={mode}>
                    {permissionLabel[mode]}
                  </Toggle>
                ))}
              </ToggleGroup>
            </Row>
            <div className="grid gap-2 py-3">
              <div className="grid gap-0.5">
                <span className="text-sm">
                  <T>Tools and permissions per agent</T>
                </span>
                <span className="text-muted-foreground text-xs">
                  <T>Each agent can narrow its tools and set its own permissions.</T>
                </span>
              </div>
              <ul className="grid gap-1">
                {agents.map((agent) => (
                  <li key={agent.name} className="flex items-center gap-2 text-sm">
                    <AgentFace agent={agent} size={16} />
                    <span className="w-16 truncate">{agent.label}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
                      {agent.tools ?? gt("All tools")} ·{" "}
                      {
                        permissionLabel[
                          (PERMISSION_MODES as ReadonlyArray<string>).includes(
                            agent.permissionMode ?? "",
                          )
                            ? (agent.permissionMode as PermissionModeId)
                            : "bypassPermissions"
                        ]
                      }
                    </span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={gt("Edit {name}", { name: agent.label })}
                      onClick={() => {
                        onOpenChange(false);
                        openAgentDialog({ kind: "edit", agent });
                      }}
                    >
                      <PencilIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
