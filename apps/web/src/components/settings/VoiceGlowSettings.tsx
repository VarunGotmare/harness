import { generateEnvironmentVoiceVisualizer } from "@t3tools/client-runtime/voice-input";
import {
  VoiceGlowTheme as VoiceGlowThemeSchema,
  type VoiceGlowSettings as GlowSettings,
  type VoiceGlowStyle,
  type VoiceGlowTheme,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { CopyIcon, ImportIcon, PlusIcon, WandIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import {
  findVoiceGlowTheme,
  resolveVoiceGlowCode,
  resolveVoiceGlowStyle,
  VOICE_GLOW_PRESETS,
  voiceGlowSwatch,
} from "../../speech/voiceGlowStyles";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { VoiceGlowCanvas, voiceGlowHeight } from "../chat/VoiceGlow";
import { VoiceGlowCodeFrame } from "../chat/VoiceGlowCodeFrame";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const SHARE_PREFIX = "vzn-glow:";
const decodeGlowTheme = Schema.decodeUnknownSync(VoiceGlowThemeSchema);

function save(next: Partial<GlowSettings>, current: GlowSettings) {
  void updateClientSettings({ voiceGlow: { ...current, ...next } });
}

function newId() {
  return `glow-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      <span className="flex justify-between">
        {props.label}
        <span className="tabular-nums text-foreground">{props.value}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.currentTarget.value))}
        className="w-full accent-primary"
      />
    </label>
  );
}

function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      {props.label}
      <div className="flex rounded-md bg-muted/60 p-0.5" role="radiogroup" aria-label={props.label}>
        {props.options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            onClick={() => props.onChange(option.value)}
            className={cn(
              "flex-1 rounded px-2 py-1 text-xs",
              props.value === option.value
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ThemeChip(props: {
  name: string;
  swatch: string;
  active: boolean;
  generated?: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      className={cn(
        "group relative flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm",
        props.active ? "border-primary bg-primary/8" : "border-border hover:bg-muted/50",
      )}
    >
      <button type="button" onClick={props.onSelect} className="flex items-center gap-2">
        <span className="h-3 w-6 rounded-sm" style={{ background: props.swatch }} />
        {props.name}
        {props.generated ? <WandIcon className="size-3 text-muted-foreground" /> : null}
      </button>
      {props.onDelete ? (
        <button
          type="button"
          aria-label={`Delete ${props.name}`}
          onClick={props.onDelete}
          className="text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function Field(props: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-3 sm:grid-cols-3", props.className)}>{props.children}</div>;
}

export function VoiceGlowSettings() {
  const gt = useGT();
  const settings = useClientSettings((value) => value.voiceGlow);
  const style = resolveVoiceGlowStyle(settings);
  const code = resolveVoiceGlowCode(settings);
  const activeTheme = findVoiceGlowTheme(settings, settings.active);
  const [themeName, setThemeName] = useState("");
  const [describe, setDescribe] = useState("");
  const [generating, setGenerating] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const prepared = Option.getOrNull(usePreparedConnection(usePrimaryEnvironmentId()));

  const edit = (patch: Partial<VoiceGlowStyle>) =>
    save({ style: { ...style, ...patch } }, settings);
  const select = (id: string) => {
    setFrameError(null);
    save({ active: id, style: null }, settings);
  };
  const addTheme = (theme: VoiceGlowTheme) => {
    save({ saved: [...settings.saved, theme], active: theme.id, style: null }, settings);
  };

  const saveTheme = () => {
    const name = themeName.trim() || gt("My glow");
    addTheme({ id: newId(), name, style, ...(code ? { code } : {}) });
    setThemeName("");
  };

  const generate = async () => {
    const description = describe.trim();
    if (!description || !prepared) return;
    setGenerating(true);
    setFrameError(null);
    try {
      const result = await runEnvironmentSpeech(
        generateEnvironmentVoiceVisualizer(prepared, description, code ?? undefined),
      );
      addTheme({
        id: newId(),
        name: result.name,
        style,
        code: result.code,
        prompt: description,
      });
      setDescribe("");
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Couldn’t make that visualizer"),
        description: thrownErrorMessage(error),
      });
    } finally {
      setGenerating(false);
    }
  };

  const share = async () => {
    const theme: VoiceGlowTheme = {
      id: newId(),
      name: activeTheme?.name ?? gt("Shared glow"),
      style,
      ...(code ? { code } : {}),
    };
    await navigator.clipboard.writeText(
      SHARE_PREFIX + btoa(unescape(encodeURIComponent(JSON.stringify(theme)))),
    );
    toastManager.add({
      type: "success",
      title: gt("Glow theme copied"),
      description: gt("Paste it into Import on any VZN."),
    });
  };

  const importTheme = () => {
    try {
      const raw = (importing ?? "").trim();
      const json = raw.startsWith(SHARE_PREFIX)
        ? decodeURIComponent(escape(atob(raw.slice(SHARE_PREFIX.length))))
        : raw;
      const parsed = decodeGlowTheme(JSON.parse(json));
      addTheme({ ...parsed, id: newId(), name: parsed.name.slice(0, 40) });
      setImporting(null);
    } catch {
      toastManager.add({ type: "error", title: gt("That isn’t a VZN glow theme") });
    }
  };

  const colors = style.colors === "theme" ? null : style.colors;
  const previewHeight = code ? 110 : Math.max(72, voiceGlowHeight(style));

  return (
    <SettingsSection id="voice-glow" title={gt("Glow")}>
      <SettingsRow
        title={gt("Dictation glow")}
        description={gt("The visualizer along the message box while you dictate.")}
        control={
          <Switch
            aria-label={gt("Dictation glow")}
            checked={settings.enabled}
            onCheckedChange={(checked) => save({ enabled: checked }, settings)}
          />
        }
      >
        <div className="mt-3 flex flex-col gap-4 pb-2">
          <div
            className="relative isolate overflow-hidden rounded-2xl border border-border bg-card"
            style={{ height: previewHeight + 36 }}
          >
            <span className="absolute top-3 left-4 text-sm text-muted-foreground">
              {gt("Listening…")}
            </span>
            <div className="absolute inset-x-0 bottom-0 -z-10" style={{ height: previewHeight }}>
              {code ? (
                <VoiceGlowCodeFrame
                  key={code}
                  code={code}
                  mode="demo"
                  colors={colors ?? []}
                  onError={setFrameError}
                />
              ) : (
                <VoiceGlowCanvas mode="demo" style={style} />
              )}
            </div>
          </div>
          {frameError ? (
            <p className="text-xs text-destructive">
              {gt("This visualizer hit an error: {error}", { error: frameError })}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {VOICE_GLOW_PRESETS.map((preset) => (
              <ThemeChip
                key={preset.id}
                name={preset.name}
                swatch={voiceGlowSwatch(preset.style, null)}
                active={settings.active === preset.id}
                onSelect={() => select(preset.id)}
              />
            ))}
            {settings.saved.map((theme) => (
              <ThemeChip
                key={theme.id}
                name={theme.name}
                swatch={voiceGlowSwatch(theme.style, null)}
                active={settings.active === theme.id}
                generated={Boolean(theme.code)}
                onSelect={() => select(theme.id)}
                onDelete={() =>
                  save(
                    {
                      saved: settings.saved.filter((saved) => saved.id !== theme.id),
                      ...(settings.active === theme.id ? { active: "aurora", style: null } : {}),
                    },
                    settings,
                  )
                }
              />
            ))}
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border p-3">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <WandIcon className="size-4" />
              {code
                ? gt("Change this visualizer with a prompt")
                : gt("Make a visualizer from a prompt")}
            </span>
            <Textarea
              value={describe}
              onChange={(event) => setDescribe(event.currentTarget.value)}
              placeholder={
                code
                  ? gt("Make the bars thinner and add sparks on loud sounds")
                  : gt("Neon synthwave mountains that pulse with my voice")
              }
              rows={2}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {prepared
                  ? gt(
                      "Uses your cleanup model. The code runs sandboxed with no file or network access.",
                    )
                  : gt("Connect to an environment to generate visualizers.")}
              </span>
              <Button
                size="sm"
                disabled={!describe.trim() || !prepared || generating}
                onClick={() => void generate()}
              >
                {generating ? gt("Making…") : code ? gt("Update") : gt("Generate")}
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1 text-xs text-muted-foreground">
              {gt("Colors")}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => edit({ colors: colors ? "theme" : ["#22d3ee", "#a78bfa"] })}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs",
                    colors
                      ? "border-border text-muted-foreground"
                      : "border-primary text-foreground",
                  )}
                >
                  {gt("App accent")}
                </button>
                {colors?.map((color, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- a gradient stop's position is its identity
                  <span key={index} className="group relative">
                    <input
                      type="color"
                      aria-label={gt("Color {n}", { n: index + 1 })}
                      value={color}
                      onChange={(event) =>
                        edit({
                          colors: colors.map((value, at) =>
                            at === index ? event.currentTarget.value : value,
                          ),
                        })
                      }
                      className="size-7 cursor-pointer rounded border border-border bg-transparent p-0.5"
                    />
                    {colors.length > 1 ? (
                      <button
                        type="button"
                        aria-label={gt("Remove color")}
                        onClick={() => edit({ colors: colors.filter((_, at) => at !== index) })}
                        className="absolute -top-1.5 -right-1.5 hidden rounded-full bg-background text-muted-foreground group-hover:block"
                      >
                        <XIcon className="size-3" />
                      </button>
                    ) : null}
                  </span>
                ))}
                {colors && colors.length < 6 ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Add color")}
                    onClick={() => edit({ colors: [...colors, colors.at(-1) ?? "#ffffff"] })}
                  >
                    <PlusIcon />
                  </Button>
                ) : null}
              </div>
            </div>
            {code ? null : (
              <>
                <Field>
                  <Segmented
                    label={gt("Shape")}
                    value={style.shape}
                    options={[
                      { value: "square", label: gt("Pixels") },
                      { value: "round", label: gt("Dots") },
                      { value: "bar", label: gt("Bars") },
                    ]}
                    onChange={(shape) => edit({ shape })}
                  />
                  <Segmented
                    label={gt("Layout")}
                    value={style.layout}
                    options={[
                      { value: "center", label: gt("Center") },
                      { value: "spread", label: gt("Spread") },
                    ]}
                    onChange={(layout) => edit({ layout })}
                  />
                </Field>
                <Field>
                  <Slider
                    label={gt("Dot size")}
                    value={style.dotSize}
                    min={2}
                    max={10}
                    step={1}
                    onChange={(dotSize) => edit({ dotSize })}
                  />
                  <Slider
                    label={gt("Spacing")}
                    value={style.gap}
                    min={1}
                    max={6}
                    step={1}
                    onChange={(gap) => edit({ gap })}
                  />
                  <Slider
                    label={gt("Height")}
                    value={style.rows}
                    min={3}
                    max={16}
                    step={1}
                    onChange={(rows) => edit({ rows })}
                  />
                  <Slider
                    label={gt("Glow")}
                    value={style.glow}
                    min={0}
                    max={2}
                    step={0.1}
                    onChange={(glow) => edit({ glow })}
                  />
                  <Slider
                    label={gt("Speed")}
                    value={style.speed}
                    min={0}
                    max={3}
                    step={0.1}
                    onChange={(speed) => edit({ speed })}
                  />
                  <Slider
                    label={gt("Sensitivity")}
                    value={style.sensitivity}
                    min={0.3}
                    max={3}
                    step={0.1}
                    onChange={(sensitivity) => edit({ sensitivity })}
                  />
                </Field>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={themeName}
              onChange={(event) => setThemeName(event.currentTarget.value)}
              placeholder={gt("Theme name")}
              className="max-w-48"
              size="sm"
            />
            <Button size="sm" variant="outline" onClick={saveTheme}>
              {gt("Save as theme")}
            </Button>
            {settings.style ? (
              <Button size="sm" variant="ghost" onClick={() => save({ style: null }, settings)}>
                {gt("Reset changes")}
              </Button>
            ) : null}
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={() => void share()}>
              <CopyIcon />
              {gt("Share")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setImporting(importing === null ? "" : null)}
            >
              <ImportIcon />
              {gt("Import")}
            </Button>
          </div>
          {importing !== null ? (
            <div className="flex gap-2">
              <Input
                value={importing}
                onChange={(event) => setImporting(event.currentTarget.value)}
                placeholder={gt("Paste a shared glow theme")}
                size="sm"
              />
              <Button size="sm" onClick={importTheme} disabled={!importing.trim()}>
                {gt("Add")}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt("Cancel")}
                onClick={() => setImporting(null)}
              >
                <Trash2Icon />
              </Button>
            </div>
          ) : null}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
