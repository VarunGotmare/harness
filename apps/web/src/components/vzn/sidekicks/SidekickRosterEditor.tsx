import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import { PaletteIcon, PlusIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { usePreparedConnection } from "../../../state/session";
import { useWorkEnvironmentId } from "../../../state/workEnvironment";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import type { VznAgent } from "../agents";
import { CharacterPicker, type CustomFaces } from "../portraits/CharacterPicker";
import { parsePortraitSpec } from "../portraits/portrait";
import { SidekickFace } from "../VznCrewTree";
import { designSidekicks } from "./designSidekicks";
import {
  clampSidekickName,
  mergeDesignedRoster,
  sidekickLook,
  sidekickRoster,
  serializeSidekickRoster,
  SIDEKICK_NAME_MAX,
  SIDEKICK_ROLE_MAX,
  type SidekickEntry,
} from "./sidekicks";

/** Edits freely and saves on blur or Enter, so a name is never re-clamped mid-word. */
function CommitInput({
  value,
  label,
  placeholder,
  maxLength,
  className,
  onCommit,
}: {
  readonly value: string;
  readonly label: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly className: string;
  readonly onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <Input
      size="sm"
      className={className}
      aria-label={label}
      placeholder={placeholder}
      value={text}
      maxLength={maxLength}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onCommit(text);
        }
      }}
    />
  );
}

/**
 * An agent's sidekick roster in its settings: the names its unnamed helpers take in turn, each
 * with a face. Anything typed here is the user's and survives a Regenerate.
 */
export function SidekickRosterEditor({
  agent,
  crew,
  customFaces,
  onChange,
}: {
  /** The agent as it is being edited, with its draft `sidekicks`. */
  readonly agent: VznAgent;
  readonly crew: ReadonlyArray<Pick<VznAgent, "label">>;
  readonly customFaces: CustomFaces;
  readonly onChange: (sidekicks: string) => void;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(useWorkEnvironmentId()));
  const roster = sidekickRoster(agent);
  const [adding, setAdding] = useState("");
  const [designing, setDesigning] = useState(false);
  const [picking, setPicking] = useState(false);
  const write = (next: ReadonlyArray<SidekickEntry>) => onChange(serializeSidekickRoster(next));
  const edit = (index: number, patch: Partial<SidekickEntry>) =>
    write(
      roster.map((entry, at) => (at === index ? { ...entry, ...patch, source: "user" } : entry)),
    );
  const add = (entry: SidekickEntry) => {
    if (roster.some((other) => other.name.toLowerCase() === entry.name.toLowerCase())) return;
    write([...roster, { ...entry, source: "user" }]);
  };

  const regenerate = async () => {
    if (!prepared || designing) return;
    setDesigning(true);
    const designed = await designSidekicks(prepared, agent, crew);
    setDesigning(false);
    if (designed === null) {
      toastManager.add({
        type: "warning",
        title: gt("Couldn't design sidekicks"),
        description: gt("They keep faces drawn from {name}'s own.", { name: agent.label }),
      });
      return;
    }
    write(mergeDesignedRoster(roster, designed));
  };

  return (
    <div className="grid gap-1.5 text-xs" data-sidekick-roster>
      <div className="flex items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="text-muted-foreground">
            <T>Sidekicks</T>
          </span>
          <span className="text-2xs text-muted-foreground">
            {gt("Helpers {name} starts take these names in turn; with none left, {fallback}.", {
              name: agent.label,
              fallback: `${agent.label} · 1`,
            })}
          </span>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button size="xs" variant="ghost" onClick={() => setPicking((open) => !open)}>
            <PaletteIcon />
            <T>Design a sidekick</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!prepared || designing}
            onClick={() => void regenerate()}
          >
            {designing ? <Spinner size="xs" /> : <RefreshCwIcon />}
            <T>Regenerate</T>
          </Button>
        </div>
      </div>
      {picking ? (
        <div className="rounded-lg border p-2">
          <CharacterPicker
            selectedId={undefined}
            selectedPortrait={undefined}
            previewSpec={agent.portraitSpec}
            styleId={agent.faceStyle}
            customFaces={customFaces}
            onPick={(skin) => {
              const name = clampSidekickName(skin.name);
              if (name) add({ name, face: skin.spec });
              setPicking(false);
            }}
            onPickCustom={(face) => {
              const name = clampSidekickName(face.name);
              const spec = parsePortraitSpec(face.portrait);
              if (name) add({ name, ...(spec ? { face: spec } : {}) });
              setPicking(false);
            }}
            onPickStyle={() => {}}
            onApplyStyleToCrew={async () => {}}
          />
        </div>
      ) : null}
      <ul className="grid gap-1">
        {roster.map((entry, index) => (
          <li key={entry.name.toLowerCase()} className="flex items-center gap-2">
            <SidekickFace
              look={sidekickLook(agent, entry.name, entry)}
              parentHex={agent.hex}
              size={28}
            />
            <CommitInput
              className="w-32 shrink-0"
              label={gt("Sidekick name")}
              value={entry.name}
              maxLength={SIDEKICK_NAME_MAX}
              onCommit={(value) => {
                const name = clampSidekickName(value);
                if (name && name !== entry.name) edit(index, { name });
              }}
            />
            <CommitInput
              className="min-w-0 flex-1"
              label={gt("What {name} does", { name: entry.name })}
              placeholder={gt("What it does")}
              value={entry.role ?? ""}
              maxLength={SIDEKICK_ROLE_MAX}
              onCommit={(role) => {
                if (role.trim() !== (entry.role ?? "")) edit(index, { role: role.trim() });
              }}
            />
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Remove {name}", { name: entry.name })}
              onClick={() => write(roster.filter((_, at) => at !== index))}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const name = clampSidekickName(adding);
          if (!name) return;
          add({ name });
          setAdding("");
        }}
      >
        <Input
          size="sm"
          value={adding}
          placeholder={gt("Add a name, like Robin")}
          onChange={(event) => setAdding(event.target.value)}
        />
        <Button size="sm" variant="outline" type="submit" disabled={!clampSidekickName(adding)}>
          <PlusIcon />
          <T>Add</T>
        </Button>
      </form>
    </div>
  );
}
