import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { useEnvironment } from "../../state/environments";
import { useRemoteModeTarget, useWorkEnvironmentId } from "../../state/workEnvironment";

/** Shows which computer Remote mode works on, and whether it is reachable. Hidden on this computer. */
export function RemoteModePill() {
  const gt = useGT();
  const target = useRemoteModeTarget();
  const workEnvironmentId = useWorkEnvironmentId();
  const environment = useEnvironment(
    target !== null && target === workEnvironmentId ? target : null,
  );
  if (environment === null) return null;
  const phase = environment.connection.phase;
  const connected = phase === "connected";
  const connecting = phase === "connecting" || phase === "reconnecting";
  return (
    <Link
      to="/settings/connections"
      className="mx-2 mb-1 flex h-7 items-center gap-2 rounded-md border px-2 text-muted-foreground text-xs hover:bg-accent hover:text-foreground"
      title={gt("Remote mode settings")}
    >
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0 rounded-full", connected ? "bg-success" : "bg-warning")}
      />
      <span className="min-w-0 flex-1 truncate">
        {connected
          ? gt("Working on {name}", { name: environment.label })
          : connecting
            ? gt("Connecting to {name}…", { name: environment.label })
            : gt("Can't reach {name}", { name: environment.label })}
      </span>
    </Link>
  );
}
