import type { VznMod, VznModKind } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ActivityIcon,
  BarChart3Icon,
  BlocksIcon,
  BookOpenIcon,
  BotIcon,
  CalendarIcon,
  ChartPieIcon,
  CheckSquareIcon,
  ClockIcon,
  CodeIcon,
  CoinsIcon,
  FlameIcon,
  GaugeIcon,
  GitBranchIcon,
  HeartIcon,
  LayoutDashboardIcon,
  ListIcon,
  MusicIcon,
  NotebookPenIcon,
  PaletteIcon,
  RocketIcon,
  SparklesIcon,
  StarIcon,
  TargetIcon,
  TimerIcon,
  TrendingUpIcon,
  TrophyIcon,
  WavesIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Textarea } from "../../ui/textarea";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { useStartChat } from "./useStartChat";

// A fixed set keeps the bundle small; an unknown name falls back to the kind's icon.
const ICONS: Readonly<Record<string, LucideIcon>> = {
  activity: ActivityIcon,
  "bar-chart": BarChart3Icon,
  "chart-bar": BarChart3Icon,
  "chart-pie": ChartPieIcon,
  "book-open": BookOpenIcon,
  bot: BotIcon,
  calendar: CalendarIcon,
  "check-square": CheckSquareIcon,
  clock: ClockIcon,
  code: CodeIcon,
  coins: CoinsIcon,
  flame: FlameIcon,
  gauge: GaugeIcon,
  "git-branch": GitBranchIcon,
  heart: HeartIcon,
  "layout-dashboard": LayoutDashboardIcon,
  list: ListIcon,
  music: MusicIcon,
  "notebook-pen": NotebookPenIcon,
  palette: PaletteIcon,
  rocket: RocketIcon,
  sparkles: SparklesIcon,
  star: StarIcon,
  target: TargetIcon,
  timer: TimerIcon,
  "trending-up": TrendingUpIcon,
  trophy: TrophyIcon,
  waves: WavesIcon,
  zap: ZapIcon,
};

const KIND_ICONS: Readonly<Record<VznModKind, LucideIcon>> = {
  panel: LayoutDashboardIcon,
  theme: PaletteIcon,
  visualizer: WavesIcon,
};

export function modIcon(mod: Pick<VznMod, "icon" | "kind">): LucideIcon {
  return (mod.icon ? ICONS[mod.icon] : undefined) ?? KIND_ICONS[mod.kind] ?? BlocksIcon;
}

export const MOD_ICON_NAMES = Object.keys(ICONS);

/** The message that asks Claude to build or change a mod; the guide it names holds the details. */
export function modBuildPrompt(kind: VznModKind, idea: string, existing?: VznMod): string {
  const what =
    kind === "theme"
      ? "theme"
      : kind === "visualizer"
        ? "voice visualizer"
        : "sidebar panel (a dashboard or tool pinned to the left sidebar)";
  if (existing) {
    return `Change my VZN mod "${existing.name}" in ${existing.directory}: ${idea.trim()}\n\nFollow the mods guide (README.md in the mods folder) and keep it working in the sandbox.`;
  }
  return `Build me a VZN mod, a ${what}: ${idea.trim()}\n\nFollow the mods guide (README.md in the mods folder). Pick a short id and one of these icons: ${MOD_ICON_NAMES.join(", ")}. When it's done, tell me its name; it shows up in VZN by itself.`;
}

/** Describe a mod in a sentence; a new chat opens with the request for Claude to build it. */
export function NewModDialog({
  onClose,
  existing,
  initialKind = "panel",
}: {
  readonly onClose: () => void;
  readonly existing?: VznMod;
  readonly initialKind?: VznModKind;
}) {
  const gt = useGT();
  const startChat = useStartChat();
  const [kind, setKind] = useState<VznModKind>(existing?.kind ?? initialKind);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const opened = await startChat(modBuildPrompt(kind, idea, existing));
    setBusy(false);
    if (opened) onClose();
  };
  const examples =
    kind === "theme"
      ? gt("Warm sepia with amber accents, easy on the eyes at night")
      : kind === "visualizer"
        ? gt("Neon bars that pulse outward from the centre")
        : gt("A dashboard of my token spend per project this week, with a goal bar");

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {existing ? gt("Change {name}", { name: existing.name }) : gt("New mod")}
          </DialogTitle>
          <DialogDescription>
            <T>
              Describe it and Claude builds it in a new chat. Panels run in a sandbox with no
              internet and can only read your VZN stats, chats, projects and agents.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            {existing ? null : (
              <ToggleGroup
                aria-label={gt("Kind of mod")}
                value={[kind]}
                onValueChange={(value) => {
                  const next = value[0] as VznModKind | undefined;
                  if (next) setKind(next);
                }}
                variant="segmented"
              >
                <Toggle value="panel">{gt("Sidebar panel")}</Toggle>
                <Toggle value="theme">{gt("Theme")}</Toggle>
                <Toggle value="visualizer">{gt("Voice visualizer")}</Toggle>
              </ToggleGroup>
            )}
            <Textarea
              aria-label={gt("What it should do")}
              placeholder={existing ? gt("What should change?") : examples}
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && idea.trim()) {
                  void start();
                }
              }}
              autoFocus
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!idea.trim() || busy} onClick={() => void start()}>
            {existing ? gt("Ask Claude") : gt("Build with Claude")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
