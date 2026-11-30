import type { DesktopBackgroundSettings } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Desktop only: keep VZN running from the tray when its window closes, and start it at login. */
export function RunInBackgroundSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const [settings, setSettings] = useState<DesktopBackgroundSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the desktop host's own settings file over IPC; it lives in the main process, not in app state
  useEffect(() => {
    let cancelled = false;
    void bridge
      ?.getBackgroundSettings?.()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  if (!bridge?.getBackgroundSettings || settings === null) return null;

  const change = async (key: "runInBackground" | "openAtLogin", value: boolean) => {
    const previous = settings;
    setSettings({ ...settings, [key]: value });
    setError(null);
    try {
      await (key === "runInBackground"
        ? bridge.setRunInBackground?.(value)
        : bridge.setOpenAtLogin?.(value));
    } catch {
      setSettings(previous);
      setError(gt("Couldn't change this setting."));
    }
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("run-in-background")}
        description={
          error ??
          gt(
            "Closing the window keeps VZN and your agents running. The crew's face in the menu bar or tray brings it back, and Quit there or in the app menu stops it.",
          )
        }
        control={
          <Switch
            checked={settings.runInBackground}
            onCheckedChange={(checked) => void change("runInBackground", checked)}
            aria-label={gt("Run in background")}
          />
        }
      />
      <SettingsRow
        {...searchableSetting("open-at-login")}
        description={
          settings.openAtLoginSupported
            ? gt("Start VZN in the menu bar or tray when you log in, without opening a window.")
            : gt("Available in the installed app on macOS and Windows.")
        }
        control={
          <Switch
            checked={settings.openAtLoginSupported && settings.openAtLogin}
            disabled={!settings.openAtLoginSupported}
            onCheckedChange={(checked) => void change("openAtLogin", checked)}
            aria-label={gt("Open at login")}
          />
        }
      />
    </>
  );
}
