import { T, useGT } from "gt-react";
import { PaletteIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { PortraitFace } from "../AgentFace";
import { useStartChat } from "../mods/useStartChat";
import { VoiceTextarea } from "../VoiceTextarea";
import { CHARACTER_SKINS, type CharacterSkin } from "./characters";
import {
  BEARD_STYLES,
  EXTRAS,
  GLASSES_STYLES,
  HAIR_STYLES,
  HAT_STYLES,
  MASK_STYLES,
  MOUTH_STYLES,
  FX_STYLES,
  EXPRESSIONS,
} from "./portrait";

/** The message that asks Claude to design a portrait and write it into the agent's file. */
function portraitDesignPrompt(agentName: string, filePath: string, idea: string): string {
  const list = (values: ReadonlyArray<string>) => values.join(", ");
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a message to Claude, which reads English
  return `Design a pixel-art face for my VZN agent "${agentName}": ${idea.trim()}

Write it into ${filePath} as a \`portrait:\` map in the YAML frontmatter, and remove any \`face:\` line. Do not change anything else in the file. VZN draws every face as the same square pixel emoticon with a bold outline; only these features change. Keys (colours are "#rrggbb"):
- skin (required): the face colour
- expression: ${list(EXPRESSIONS)}
- hair, hairStyle: ${list(HAIR_STYLES)}
- eyes (pupil colour)
- beard: ${list(BEARD_STYLES)}; beardColor
- mouth: ${list(MOUTH_STYLES)}
- glasses: ${list(GLASSES_STYLES)}; glassesColor
- hat: ${list(HAT_STYLES)}; hatColor, hatBand
- mask (covers the face): ${list(MASK_STYLES)}; maskColor, maskAccent
- accent (headband colour)
- extras (a list): ${list(EXTRAS)}
- fx, a signature animation: ${list(FX_STYLES)}; fxColor

Pick the parts and colours that make the face read clearly at small sizes, then tell me what you chose.`;
}

const matches = (skin: CharacterSkin, query: string) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [skin.name, skin.from, ...skin.fits].some((text) => text.toLowerCase().includes(needle));
};

/** Every character face, searchable, plus a way to have Claude design a new one. */
export function CharacterPicker({
  selectedId,
  customSelected,
  agentName,
  filePath,
  onPick,
}: {
  readonly selectedId: string | undefined;
  readonly customSelected: boolean;
  readonly agentName: string;
  /** The saved agent file; a new agent has none yet, so Claude has nowhere to write. */
  readonly filePath: string | undefined;
  readonly onPick: (skin: CharacterSkin) => void;
}) {
  const gt = useGT();
  const startChat = useStartChat();
  const [query, setQuery] = useState("");
  const [describing, setDescribing] = useState(false);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = CHARACTER_SKINS.filter((skin) => matches(skin, query));

  const design = async (text = idea) => {
    if (!text.trim() || !filePath || busy) return;
    setBusy(true);
    await startChat(portraitDesignPrompt(agentName, filePath, text));
    setBusy(false);
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            aria-label={gt("Search characters")}
            placeholder={gt("Search by name, show or role")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Button
          variant={describing ? "secondary" : "outline"}
          size="sm"
          onClick={() => setDescribing((open) => !open)}
        >
          <PaletteIcon />
          <T>Describe your own</T>
        </Button>
      </div>
      {describing ? (
        <div className="grid gap-2 rounded-lg border bg-card p-2.5">
          {filePath ? (
            <>
              <VoiceTextarea
                ownerKey={`portrait:${agentName}`}
                aria-label={gt("Describe the face")}
                placeholder={gt("A grumpy pirate captain with a red beard and an eyepatch")}
                value={idea}
                onValueChange={setIdea}
                onSend={(text) => void design(text)}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs">
                  <T>Claude designs it in a new chat and saves it to this agent.</T>
                </span>
                <Button size="sm" disabled={!idea.trim() || busy} onClick={() => void design()}>
                  <T>Design with Claude</T>
                </Button>
              </div>
            </>
          ) : (
            <span className="text-muted-foreground text-xs">
              <T>Save the agent first, then Claude can design a face for it.</T>
            </span>
          )}
        </div>
      ) : null}
      {customSelected ? (
        <span className="text-muted-foreground text-xs">
          <T>This agent has a custom face. Pick a character to replace it.</T>
        </span>
      ) : null}
      <div className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5 overflow-y-auto pe-1">
        {shown.map((skin) => (
          <button
            key={skin.id}
            type="button"
            aria-label={`${skin.name}, ${skin.from}`}
            aria-pressed={selectedId === skin.id}
            onClick={() => onPick(skin)}
            className={cn(
              "grid cursor-pointer justify-items-center gap-1 rounded-lg border p-1.5 transition-colors hover:bg-accent",
              selectedId === skin.id && "border-primary bg-accent",
            )}
          >
            <PortraitFace spec={skin.spec} size={48} />
            <span className="w-full truncate text-center text-2xs leading-tight">{skin.name}</span>
          </button>
        ))}
        {shown.length === 0 ? (
          <span className="col-span-full py-4 text-center text-muted-foreground text-xs">
            <T>No character matches. Describe your own instead.</T>
          </span>
        ) : null}
      </div>
    </div>
  );
}
