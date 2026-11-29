import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowRightIcon,
  BookOpenIcon,
  FolderPlusIcon,
  GitBranchIcon,
  PlusIcon,
} from "lucide-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useEnvironmentProviders } from "../../state/environments";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

/** The composer's + menu: what a Space can take in before its first message. */
export function SpacePlusMenu({
  onAddFolder,
  onAddRepo,
  onInstructions,
}: {
  readonly onAddFolder: () => void;
  readonly onAddRepo: () => void;
  readonly onInstructions: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-sm" variant="ghost" aria-label={gt("Add to this space")} />}
      >
        <PlusIcon />
      </MenuTrigger>
      <MenuPopup side="top" align="start">
        <MenuItem onClick={onAddFolder}>
          <FolderPlusIcon />
          <T>Work in a local folder</T>
        </MenuItem>
        <MenuItem onClick={onAddRepo}>
          <GitBranchIcon />
          <T>Add a repo</T>
        </MenuItem>
        <MenuItem onClick={onInstructions}>
          <BookOpenIcon />
          <T>Instructions and memory</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

const RING = 2 * Math.PI * 7;

/** How much of the plan's limits are used, as a ring; its popover lists each limit. */
export function SpaceUsageRing({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { timestampFormat } = usePrimarySettings();
  const provider = useEnvironmentProviders()
    .get(environmentId)
    ?.find((candidate) => String(candidate.driver) === "claudeAgent");
  const windows = provider?.usageLimits?.windows ?? [];
  if (windows.length === 0) return null;
  const used = Math.max(...windows.map((window) => window.usedPercent));
  const tone = used >= 90 ? "text-destructive" : used >= 70 ? "text-warning" : "text-info";
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Plan usage: {used}% used", { used: Math.round(used) })}
          />
        }
      >
        <svg viewBox="0 0 18 18" className={`size-4.5 -rotate-90 ${tone}`} aria-hidden>
          <circle cx="9" cy="9" r="7" fill="none" strokeWidth="2.5" className="stroke-muted" />
          <circle
            cx="9"
            cy="9"
            r="7"
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            stroke="currentColor"
            strokeDasharray={RING}
            strokeDashoffset={RING * (1 - Math.max(used, 2) / 100)}
          />
        </svg>
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" className="w-80">
        <div className="grid gap-3">
          <div className="flex items-center text-sm">
            <span className="flex-1 text-muted-foreground">
              <T>Plan usage limits</T>
            </span>
            <Link to="/usage" className="inline-flex items-center gap-1 hover:underline">
              <T>See all</T>
              <ArrowRightIcon className="size-3.5" />
            </Link>
          </div>
          {windows.map((window) => (
            <div key={window.id} className="grid gap-1.5">
              <div className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{window.label}</span>
                {window.resetsAt ? (
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {gt("Resets {when}", {
                      when: formatUpcomingTimestamp(window.resetsAt, timestampFormat),
                    })}
                  </span>
                ) : null}
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {Math.round(window.usedPercent)}%
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-info"
                  style={{ width: `${Math.max(window.usedPercent, 1)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
