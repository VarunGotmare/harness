import { T, useGT } from "gt-react";
import type { ClaudeCustomFace, ClaudeFaceStyle } from "@t3tools/contracts";
import { PaletteIcon, PlusIcon, UsersIcon } from "lucide-react";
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
  FACE_SHAPES,
  MAX_FX_FRAMES,
  faceShape,
  parsePortraitSpec,
  type FaceShape,
  type PortraitSpec,
} from "./portrait";

/** The message that asks Claude to design a new character and save it with the user's faces. */
function portraitDesignPrompt(facesDirectory: string, idea: string, shape: FaceShape): string {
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
- pixels: 24 strings of 24 characters, laid over the face. Each character is a palette key, or "." to leave that pixel as it is. Row 0 is the top. The eyes sit at x 6-8 and 15-17 on rows 11-12, the mouth is around row 17, and hats live in rows 0-6. VZN adds the black outline around everything for you.

The face will be drawn in the "${shape.name}" style, whose head covers these cells (f face, e ear, n neck), so fit hand-drawn pixels to it:
${shape.rows.join("\n")}
- fxFrames: 1 to ${MAX_FX_FRAMES} grids drawn like pixels and played in turn now and then, instead of fx. Use them for a custom move, like hearts popping over the eyes or a siren light flashing on a cap.

Use the parts where they fit and draw only what's missing. Pick colours that read clearly at small sizes, then tell me what you chose. It appears under "Your characters" in the agent editor's face picker.`;
}

/** The message that asks Claude to design a new face style: a head shape every character can wear. */
function styleDesignPrompt(stylesDirectory: string, idea: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a message to Claude, which reads English
  return `Design a new face style for VZN's pixel characters: ${idea.trim()}

A style is the head shape every character is drawn on; VZN draws the hair, eyes, mouth, beards, hats and masks on top. Save it as a new JSON file in ${stylesDirectory}/ (create the folder if needed), named after the style in lowercase letters, digits and hyphens, like \`tall-oval.json\`, with a name no other file there uses. Do not change any other file. The file holds \`{"name": "<display name>", "rows": [...]}\`, where rows is exactly 24 strings of exactly 24 characters:
- f: face
- e: ear (drawn a little darker than the face)
- n: neck (can run off the bottom edge)
- .: empty

Rules, or VZN rejects the style:
- The eyes always sit at x 6-8 and 15-17 on rows 11-12, and the mouth at x 9-14 on row 17, so those cells must be f.
- Keep a one-cell empty border on the left, right and top, where VZN draws the black outline.
- Keep it symmetrical so faces don't look lopsided.

For reference, this is the built-in Rounded style:
${FACE_SHAPES[1]!.rows.join("\n")}

Tell me what you made. It appears in the Style row of the agent editor's face picker.`;
}

export interface CustomFaces {
  readonly faces: ReadonlyArray<ClaudeCustomFace>;
  /** Null when the host is too old to keep custom faces. */
  readonly directory: string | null;
  readonly styles: ReadonlyArray<ClaudeFaceStyle>;
  readonly stylesDirectory: string | null;
  /** The lead's style, which a new agent starts with so the crew matches. */
  readonly crewStyle: string | undefined;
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
  previewSpec,
  styleId,
  customFaces,
  onPick,
  onPickCustom,
  onPickStyle,
  onApplyStyleToCrew,
}: {
  readonly selectedId: string | undefined;
  /** The agent's custom portrait JSON, when it wears one instead of a character. */
  readonly selectedPortrait: string | undefined;
  /** The face the style buttons preview: the agent's own, when it has one. */
  readonly previewSpec: PortraitSpec | undefined;
  readonly styleId: string | undefined;
  readonly customFaces: CustomFaces;
  readonly onPick: (skin: CharacterSkin) => void;
  readonly onPickCustom: (face: ClaudeCustomFace) => void;
  readonly onPickStyle: (styleId: string) => void;
  readonly onApplyStyleToCrew: (styleId: string) => Promise<void>;
}) {
  const gt = useGT();
  const startChat = useStartChat();
  const [query, setQuery] = useState("");
  const [describing, setDescribing] = useState<"face" | "style" | null>(null);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const { faces, directory, styles, stylesDirectory, refresh } = customFaces;
  const shapes = [...FACE_SHAPES, ...styles];
  const shape = faceShape(styleId, styles);
  const preview = previewSpec ?? CHARACTER_SKINS[0]!.spec;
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

  const target = describing === "style" ? stylesDirectory : directory;
  const design = async (text = idea) => {
    if (!text.trim() || !target || busy) return;
    setBusy(true);
    await startChat(
      describing === "style"
        ? styleDesignPrompt(target, text)
        : portraitDesignPrompt(target, text, shape),
    );
    setBusy(false);
  };
  const toggle = (mode: "face" | "style") => {
    setDescribing((open) => (open === mode ? null : mode));
    setIdea("");
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">
          <T>Style</T>
        </span>
        <Button
          variant="ghost"
          size="compact"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onApplyStyleToCrew(shape.id);
            setBusy(false);
            setApplied(true);
          }}
        >
          <UsersIcon />
          {applied ? <T>Applied to every agent</T> : <T>Use for every agent</T>}
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {shapes.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={shape.id === option.id}
            onClick={() => {
              setApplied(false);
              onPickStyle(option.id);
            }}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-lg border py-1 ps-1 pe-2.5 transition-colors hover:bg-accent",
              shape.id === option.id && "border-primary bg-accent",
            )}
          >
            <PortraitFace spec={preview} shape={option} size={32} />
            <span className="text-xs">{option.name}</span>
          </button>
        ))}
        <button
          type="button"
          aria-pressed={describing === "style"}
          onClick={() => toggle("style")}
          className={cn(
            "flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1 text-muted-foreground text-xs transition-colors hover:bg-accent",
            describing === "style" && "border-primary bg-accent",
          )}
        >
          <PlusIcon className="size-3.5" />
          <T>New style</T>
        </button>
      </div>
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
          variant={describing === "face" ? "secondary" : "outline"}
          size="sm"
          onClick={() => toggle("face")}
        >
          <PaletteIcon />
          <T>Describe your own</T>
        </Button>
      </div>
      {describing ? (
        <div className="grid gap-2 rounded-lg border bg-card p-2.5">
          {target ? (
            <>
              <VoiceTextarea
                ownerKey={describing === "style" ? "portrait-style:new" : "portrait:new"}
                aria-label={
                  describing === "style" ? gt("Describe the style") : gt("Describe the face")
                }
                placeholder={
                  describing === "style"
                    ? gt("Tall oval heads with a pointed chin and big ears")
                    : gt("A grumpy pirate captain with a red beard and an eyepatch")
                }
                value={idea}
                onValueChange={setIdea}
                onSend={(text) => void design(text)}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs">
                  {describing === "style" ? (
                    <T>Claude designs it in a new chat and adds it to your styles.</T>
                  ) : (
                    <T>Claude designs it in a new chat and adds it to your characters.</T>
                  )}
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
            <PortraitFace spec={spec} shape={shape} size={48} />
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
            <PortraitFace spec={skin.spec} shape={shape} size={48} />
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
