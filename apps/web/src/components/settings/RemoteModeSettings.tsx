import { connectionStatusText } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { setRemoteModeTarget, useRemoteModeTarget } from "../../state/workEnvironment";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const THIS_COMPUTER = "this-computer";

/** Picks the computer that new chats, Spaces, agents, routines, mods and plugins live on. */
export function RemoteModeSettings() {
  const gt = useGT();
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const target = useRemoteModeTarget();
  const { environments } = useEnvironments();
  const others = environments.filter(
    (environment) => environment.environmentId !== primaryEnvironmentId,
  );
  const chosen = others.find((environment) => environment.environmentId === target) ?? null;
  const value = chosen ? chosen.environmentId : THIS_COMPUTER;
  const items: Record<string, string> = {
    [THIS_COMPUTER]: gt("This computer"),
    ...Object.fromEntries(
      others.map((environment) => [environment.environmentId, environment.label]),
    ),
  };
  const connected = chosen?.connection.phase === "connected";

  const description = chosen
    ? [
        gt(
          "New chats, Spaces, agents, routines, mods and plugins use {name}, and work runs there. Chats from both computers stay in the sidebar.",
          { name: chosen.label },
        ),
        connected ? null : connectionStatusText(chosen.connection, messages),
      ]
        .filter(Boolean)
        .join(" ")
    : others.length === 0
      ? gt(
          "Use another computer's chats and work from here. First pair it: on that computer open Sharing & access, turn on Network access or Tailscale HTTPS, create a pairing link, then add it under Environments below.",
        )
      : gt(
          "Use another computer's chats and work from here. That computer hosts everything and must stay on.",
        );

  return (
    <SettingsRow
      {...searchableSetting("remote-mode")}
      title={gt("Work on")}
      description={description}
      status={
        chosen ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={cn("size-1.5 rounded-full", connected ? "bg-success" : "bg-warning")}
            />
            {connected ? gt("Connected to {name}", { name: chosen.label }) : gt("Not connected")}
          </span>
        ) : null
      }
      control={
        <Select
          value={value}
          items={items}
          disabled={others.length === 0 && chosen === null}
          onValueChange={(next) => {
            if (next === null) return;
            setRemoteModeTarget(next === THIS_COMPUTER ? null : (next as EnvironmentId));
          }}
        >
          <SelectTrigger size="sm" className="w-44" aria-label={gt("Work on")}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {Object.entries(items).map(([id, label]) => (
              <SelectItem hideIndicator key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
