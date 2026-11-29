import { T, useGT } from "gt-react";
import type { ClaudeCustomFace } from "@t3tools/contracts";
import { PaletteIcon } from "lucide-react";
import { useEffect, useState } from "react";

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
  MAX_FX_FRAMES,
  parsePortraitSpec,
} from "./portrait";

/** The message that asks Claude to design a new character and save it with the user's faces. */
function portraitDesignPrompt(facesDirectory: string, idea: string): string {
  const list = (values: ReadonlyArray<string>) => values.join(", ");
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a message to Claude, which reads English
  return `Design a new pixel-art character face for VZN: ${idea.trim()}

Save it as a new JSON file in ${facesDirectory}/ (create the folder if needed). Name the file after the character in lowercase letters, digits and hyphens, like \`pirate-captain.json\`, and pick a name no other file there uses. Do not change any other file, including agent files. The file holds \`{"name": "<display name>", "portrait": {...}}\`. VZN draws every face as the same square pixel emoticon with a bold outline; only these features change. Portrait keys (colours are "#rrggbb"):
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
- fx, a ready-made signature animation: ${list(FX_STYLES)}; fxColor

Draw anything the parts don't cover yourself, such as a police cap, a badge, heart-shaped lenses or a custom animation:
- palette: a map of single characters to colours, like {"c": "#1d2a5a", "g": "#f2c94c"}
- pixels: 24 strings of 24 characters, laid over the face. Each character is a palette key, or "." to leave that pixel as it is. Row 0 is the top. The face square fills x 2-21 and y 4-21, the eyes sit at x 6-8 and 15-17 on rows 11-12, the mouth is around row 17, and hats live in rows 0-6. VZN adds the black outline around everything for you.
- fxFrames: 1 to ${MAX_FX_FRAMES} grids drawn like pixels and played in turn now and then, instead of fx. Use them for a custom move, like hearts popping over the eyes or a siren light flashing on a cap.

Use the parts where they fit and draw only what's missing. Pick colours that read clearly at small sizes, then tell me what you chose. It appears under "Your characters" in the agent editor's face picker.`;
}

export interface CustomFaces {
  readonly faces: ReadonlyArray<ClaudeCustomFace>;
  /** Null when the host is too old to keep custom faces. */
  readonly directory: string | null;
  readonly refresh: () => void;
}

const matches = (skin: CharacterSkin, query: string) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [skin.name, skin.from, ...skin.fits].some((text) => text.toLowerCase().includes(needle));
};

/** Every character face, searchable, plus a way to have Claude design a new one. */
export function CharacterPicker({
  selectedId,
  selectedPortrait,
  customFaces,
  onPick,
  onPickCustom,
}: {
  readonly selectedId: string | undefined;
  /** The agent's custom portrait JSON, when it wears one instead of a character. */
  readonly selectedPortrait: string | undefined;
  readonly customFaces: CustomFaces;
  readonly onPick: (skin: CharacterSkin) => void;
  readonly onPickCustom: (face: ClaudeCustomFace) => void;
}) {
  const gt = useGT();
  const startChat = useStartChat();
  const [query, setQuery] = useState("");
  const [describing, setDescribing] = useState(false);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const { faces, directory, refresh } = customFaces;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies -- a chat may have saved a new face file since the list loaded; refresh once per open
  useEffect(() => refresh(), []);
  const shown = CHARACTER_SKINS.filter((skin) => matches(skin, query));
  const needle = query.trim().toLowerCase();
  const yours = faces.flatMap((face) => {
    const spec = parsePortraitSpec(face.portrait);
    return spec && face.name.toLowerCase().includes(needle) ? [{ face, spec }] : [];
  });
  const customSelected = Boolean(selectedPortrait);
  const known = yours.some(({ face }) => face.portrait === selectedPortrait);

  const design = async (text = idea) => {
    if (!text.trim() || !directory || busy) return;
    setBusy(true);
    await startChat(portraitDesignPrompt(directory, text));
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
          {directory ? (
            <>
              <VoiceTextarea
                ownerKey="portrait:new"
                aria-label={gt("Describe the face")}
                placeholder={gt("A grumpy pirate captain with a red beard and an eyepatch")}
                value={idea}
                onValueChange={setIdea}
                onSend={(text) => void design(text)}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs">
                  <T>Claude designs it in a new chat and adds it to your characters.</T>
                </span>
                <Button size="sm" disabled={!idea.trim() || busy} onClick={() => void design()}>
                  <T>Design with Claude</T>
                </Button>
              </div>
            </>
          ) : (
            <span className="text-muted-foreground text-xs">
              <T>Update VZN on this computer to design your own characters.</T>
            </span>
          )}
        </div>
      ) : null}
      {customSelected && !known ? (
        <span className="text-muted-foreground text-xs">
          <T>This agent has a custom face. Pick a character to replace it.</T>
        </span>
      ) : null}
      <div className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5 overflow-y-auto pe-1">
        {yours.length > 0 ? (
          <span className="col-span-full text-muted-foreground text-xs">
            <T>Your characters</T>
          </span>
        ) : null}
        {yours.map(({ face, spec }) => (
          <button
            key={face.id}
            type="button"
            aria-label={face.name}
            aria-pressed={selectedPortrait === face.portrait}
            onClick={() => onPickCustom(face)}
            className={cn(
              "grid cursor-pointer justify-items-center gap-1 rounded-lg border p-1.5 transition-colors hover:bg-accent",
              selectedPortrait === face.portrait && "border-primary bg-accent",
            )}
          >
            <PortraitFace spec={spec} size={48} />
            <span className="w-full truncate text-center text-2xs leading-tight">{face.name}</span>
          </button>
        ))}
        {yours.length > 0 ? (
          <span className="col-span-full pt-1 text-muted-foreground text-xs">
            <T>Characters</T>
          </span>
        ) : null}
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
        {shown.length === 0 && yours.length === 0 ? (
          <span className="col-span-full py-4 text-center text-muted-foreground text-xs">
            <T>No character matches. Describe your own instead.</T>
          </span>
        ) : null}
      </div>
    </div>
  );
}
