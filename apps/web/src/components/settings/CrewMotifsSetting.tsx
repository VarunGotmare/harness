import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { playCrewMotif } from "../../crewMotifPlayer";
import { NEUTRAL_MOTIF, crewMotif } from "../../lib/crewMotifs";
import { hasNotificationSound, unlockNotificationAudio } from "../../threadNotifications";
import { useVznAgents } from "../vzn/useAgentWorkspace";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** The gap between one crew member's preview motif and the next. */
const PREVIEW_GAP_MS = 520;

export function CrewMotifsSetting() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const enabled = useScopedSettings((settings) => settings.crewMotifsEnabled);
  const updateSettings = useUpdateScopedSettings();
  const { agents } = useVznAgents();
  const [previewing, setPreviewing] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const soundOn = hasNotificationSound(mode);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the preview's pending note timers on unmount
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );

  const preview = () => {
    unlockNotificationAudio();
    for (const timer of timers.current) clearTimeout(timer);
    const motifs = agents.length > 0 ? agents.map(crewMotif) : [NEUTRAL_MOTIF];
    setPreviewing(true);
    timers.current = motifs.map((motif, index) =>
      setTimeout(() => playCrewMotif(motif, "finish"), 60 + index * PREVIEW_GAP_MS),
    );
    timers.current.push(
      setTimeout(() => setPreviewing(false), 60 + motifs.length * PREVIEW_GAP_MS),
    );
  };

  return (
    <SettingsRow
      {...searchableSetting("crew-motifs")}
      description={
        soundOn
          ? gt(
              "Each agent plays its own short melody when its work starts, finishes or needs you, instead of the usual alert. Phones also give a short buzz.",
            )
          : gt("Turn on a sound option above to hear crew motifs.")
      }
      control={
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={!soundOn || !enabled || previewing}
            onClick={preview}
          >
            <T>Preview</T>
          </Button>
          <Switch
            checked={enabled}
            disabled={!soundOn}
            onCheckedChange={(checked) => updateSettings({ crewMotifsEnabled: checked })}
            aria-label={gt("Crew motifs")}
          />
        </div>
      }
    />
  );
}
