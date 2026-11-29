import { T } from "gt-react";
import { DESKTOP_DOWNLOAD_URL } from "~/branding";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/** Setup steps for another computer: install VZN, then run `command`. */
export function InstallVznCommands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">
        <T>
          Install VZN on that computer from{" "}
          <a
            className="underline underline-offset-2 hover:text-foreground"
            href={DESKTOP_DOWNLOAD_URL}
            target="_blank"
            rel="noreferrer noopener"
          >
            VZN releases
          </a>
          , then run
        </T>
      </p>
      <CommandBlock command={command} />
    </div>
  );
}
