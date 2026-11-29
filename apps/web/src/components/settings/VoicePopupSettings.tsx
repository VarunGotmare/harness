import { DEFAULT_VOICE_POPUP_SETTINGS } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

/** Shows an Electron accelerator the way the keyboard reads on this computer. */
function shortcutLabel(accelerator: string) {
  return accelerator
    .split("+")
    .map((part) =>
      part === "CommandOrControl" || part === "CmdOrCtrl"
        ? isMac
          ? "Cmd"
          : "Ctrl"
        : part === "Alt" && isMac
          ? "Option"
          : part,
    )
    .join(" + ");
}

/** Settings > Voice: the popup a system-wide shortcut opens to talk to VZN from any app. */
export function VoicePopupSettings() {
  const gt = useGT();
  const current = useClientSettings().voicePopup;
  const [shortcut, setShortcut] = useState(current.shortcut);
  if (typeof window === "undefined" || !window.desktopBridge?.voicePopup) return null;
  const triggerLabel =
    current.shortcut === "RightAlt"
      ? isMac
        ? gt("Double-tap or hold Right Option")
        : gt("Double-tap or hold Right Alt")
      : shortcutLabel(current.shortcut);
  const save = (next: Partial<typeof current>) =>
    void updateClientSettings({ voicePopup: { ...current, ...next } });

  return (
    <SettingsSection id="voice-popup" title={gt("Voice popup")}>
      <SettingsRow
        title={gt("Talk to VZN from any app")}
        description={gt(
          "{shortcut} opens a small popup at the bottom-right of your screen. Say or type a prompt. Name a project, chat, Space or agent and it goes there; otherwise it starts a new chat. Tab changes where it goes, Enter sends, Esc closes.",
          { shortcut: triggerLabel },
        )}
        control={
          <Switch
            aria-label={gt("Voice popup")}
            checked={current.enabled}
            onCheckedChange={(checked) => save({ enabled: checked })}
          />
        }
      />
      <SettingsRow
        title={gt("Shortcut")}
        description={gt(
          "RightAlt means double-tap Right Alt (Right Option on Mac) to open and again to send, or hold it while you talk and let go to send. You can also use a key combination like CommandOrControl+Shift+Space.",
        )}
        control={
          <Input
            className="w-64"
            aria-label={gt("Voice popup shortcut")}
            value={shortcut}
            disabled={!current.enabled}
            onChange={(event) => setShortcut(event.target.value)}
            onBlur={() => {
              const next = shortcut.trim() || DEFAULT_VOICE_POPUP_SETTINGS.shortcut;
              setShortcut(next);
              if (next !== current.shortcut) save({ shortcut: next });
            }}
          />
        }
      />
    </SettingsSection>
  );
}
