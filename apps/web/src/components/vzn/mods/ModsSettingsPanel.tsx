import type { VznMod } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, MoreHorizontalIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../../confirmDialog";
import { useCustomThemes } from "../../../hooks/useCustomThemes";
import { updateClientSettings, useClientSettings } from "../../../hooks/useSettings";
import { VOICE_GLOW_PRESETS } from "../../../speech/voiceGlowStyles";
import { removeCustomThemes } from "../../../themePalette";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { clearModStorage } from "./modDocument";
import { ModIcon, NewModDialog } from "./modParts";
import { useMods } from "./useMods";
import { setVznPrefs, useVznPrefs } from "../vznPrefs";

function ModMenu({
  mod,
  onChange,
  onRemove,
}: {
  readonly mod: VznMod;
  readonly onChange: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt("More for {name}", { name: mod.name })}
          />
        }
      >
        <MoreHorizontalIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={onChange}>
          <BotIcon />
          <T>Change with Claude</T>
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onRemove}>
          <Trash2Icon />
          <T>Remove</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ModTitle({ mod }: { readonly mod: VznMod }) {
  return (
    <span className="flex items-center gap-2">
      <ModIcon mod={mod} className="size-4 text-muted-foreground" />
      {mod.name}
    </span>
  );
}

/** Everything the user built on top of VZN, each with a switch to turn it off. */
export function ModsSettingsPanel() {
  const gt = useGT();
  const { mods, directory, setSwitches, removeMod } = useMods();
  const customThemes = useCustomThemes();
  const prefs = useVznPrefs();
  const glow = useClientSettings((settings) => settings.voiceGlow);
  const [building, setBuilding] = useState<VznMod["kind"] | null>(null);
  const [changing, setChanging] = useState<VznMod | null>(null);
  const panels = mods.filter((mod) => mod.kind === "panel");
  const themes = mods.filter((mod) => mod.kind === "theme");
  const visualizers = mods.filter((mod) => mod.kind === "visualizer");

  const remove = async (mod: VznMod) => {
    const message = gt("Remove {name}? Its folder is deleted from your computer.", {
      name: mod.name,
    });
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    await removeMod(mod.id);
    clearModStorage(mod.id);
  };

  const modRow = (mod: VznMod, control: React.ReactNode) => (
    <SettingsRow
      key={mod.id}
      title={<ModTitle mod={mod} />}
      description={mod.description || undefined}
      control={
        <div className="flex items-center gap-2">
          {control}
          <ModMenu mod={mod} onChange={() => setChanging(mod)} onRemove={() => void remove(mod)} />
        </div>
      }
    />
  );

  const empty = (text: string) => (
    <div className="px-4 py-3 text-muted-foreground text-sm">{text}</div>
  );

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt("Built in")}>
        <SettingsRow
          title={gt("Your name")}
          description={gt(
            "The new chat headline greets you by it. Leave it empty to keep names out.",
          )}
          control={
            <Input
              aria-label={gt("Your name")}
              className="w-44"
              placeholder={gt("Your name")}
              defaultValue={prefs.yourName}
              onBlur={(event) => setVznPrefs({ yourName: event.currentTarget.value.trim() })}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          }
        />
        <SettingsRow
          title={gt("Fresh headlines")}
          description={gt(
            "Claude Haiku writes new lines for the new chat headline from your name, crew and recent chats. Off keeps the built-in lines.",
          )}
          control={
            <Switch
              aria-label={gt("Fresh headlines")}
              checked={prefs.freshHeadlines}
              onCheckedChange={(checked) => setVznPrefs({ freshHeadlines: checked })}
            />
          }
        />
        <SettingsRow
          title={gt("New chat stats")}
          description={gt(
            "Your tokens, plan limits, streak, models and busiest agents under the composer of a new chat.",
          )}
          control={
            <Switch
              aria-label={gt("New chat stats")}
              checked={prefs.newChatStats}
              onCheckedChange={(checked) => setVznPrefs({ newChatStats: checked })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title={gt("Sidebar panels")}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => setBuilding("panel")}>
            <PlusIcon />
            <T>New mod</T>
          </Button>
        }
      >
        {panels.length === 0
          ? empty(
              gt(
                "Dashboards and tools you build show up here. Describe one and Claude builds it, then it's pinned to the sidebar.",
              ),
            )
          : panels.map((mod) =>
              modRow(
                mod,
                <>
                  <span className="text-muted-foreground text-xs">
                    <T>In sidebar</T>
                  </span>
                  <Switch
                    aria-label={gt("Show {name} in the sidebar", { name: mod.name })}
                    checked={mod.pinned}
                    disabled={!mod.enabled}
                    onCheckedChange={(pinned) => void setSwitches(mod.id, { pinned })}
                  />
                  <span className="ml-2 text-muted-foreground text-xs">
                    <T>On</T>
                  </span>
                  <Switch
                    aria-label={gt("Turn {name} on or off", { name: mod.name })}
                    checked={mod.enabled}
                    onCheckedChange={(enabled) => void setSwitches(mod.id, { enabled })}
                  />
                </>,
              ),
            )}
      </SettingsSection>

      <SettingsSection
        title={gt("Themes")}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => setBuilding("theme")}>
            <PlusIcon />
            <T>New theme</T>
          </Button>
        }
      >
        {themes.map((mod) =>
          modRow(
            mod,
            <Switch
              aria-label={gt("Use {name}", { name: mod.name })}
              checked={mod.enabled}
              onCheckedChange={async (enabled) => {
                // One theme at a time: turning one on turns the others off.
                if (enabled) {
                  for (const other of themes) {
                    if (other.id !== mod.id && other.enabled) {
                      await setSwitches(other.id, { enabled: false });
                    }
                  }
                }
                await setSwitches(mod.id, { enabled });
              }}
            />,
          ),
        )}
        {customThemes.map((theme) => (
          <SettingsRow
            key={theme.id}
            title={theme.label}
            description={gt("Imported app theme. Pick it in Appearance.")}
            control={
              <div className="flex items-center gap-2">
                <Button size="xs" variant="ghost" render={<Link to="/settings/appearance" />}>
                  <T>Appearance</T>
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("Remove {name}", { name: theme.label })}
                  onClick={() => removeCustomThemes([theme.id])}
                >
                  <Trash2Icon />
                </Button>
              </div>
            }
          />
        ))}
        {themes.length === 0 && customThemes.length === 0
          ? empty(gt("Themes you build or import show up here."))
          : null}
      </SettingsSection>

      <SettingsSection
        title={gt("Voice visualizers")}
        headerAction={
          <Button size="xs" variant="outline" render={<Link to="/settings/voice" />}>
            <T>Voice settings</T>
          </Button>
        }
      >
        {glow.saved.map((theme) => (
          <SettingsRow
            key={theme.id}
            title={theme.name}
            description={theme.prompt ?? (theme.code ? gt("Made from a prompt") : undefined)}
            control={
              <div className="flex items-center gap-2">
                <Switch
                  aria-label={gt("Use {name} while dictating", { name: theme.name })}
                  checked={glow.active === theme.id}
                  onCheckedChange={(checked) =>
                    void updateClientSettings({
                      voiceGlow: {
                        ...glow,
                        active: checked ? theme.id : (VOICE_GLOW_PRESETS[0]?.id ?? glow.active),
                        style: null,
                      },
                    })
                  }
                />
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("Remove {name}", { name: theme.name })}
                  onClick={() =>
                    void updateClientSettings({
                      voiceGlow: {
                        ...glow,
                        saved: glow.saved.filter((saved) => saved.id !== theme.id),
                        active:
                          glow.active === theme.id
                            ? (VOICE_GLOW_PRESETS[0]?.id ?? glow.active)
                            : glow.active,
                      },
                    })
                  }
                >
                  <Trash2Icon />
                </Button>
              </div>
            }
          />
        ))}
        {visualizers.map((mod) =>
          modRow(
            mod,
            <Switch
              aria-label={gt("Turn {name} on or off", { name: mod.name })}
              checked={mod.enabled}
              onCheckedChange={(enabled) => void setSwitches(mod.id, { enabled })}
            />,
          ),
        )}
        {glow.saved.length === 0 && visualizers.length === 0
          ? empty(gt("Visualizers you save or make from a prompt in Voice settings show up here."))
          : null}
      </SettingsSection>

      {directory ? (
        <p className="px-4 text-muted-foreground text-xs">
          {gt("Mods live in {directory}. Any chat can build one: just ask Claude for a mod.", {
            directory,
          })}
        </p>
      ) : null}

      {building ? <NewModDialog initialKind={building} onClose={() => setBuilding(null)} /> : null}
      {changing ? <NewModDialog existing={changing} onClose={() => setChanging(null)} /> : null}
    </SettingsPageContainer>
  );
}
