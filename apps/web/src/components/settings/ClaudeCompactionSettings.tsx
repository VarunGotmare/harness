import { formatTokens } from "@t3tools/shared/usageFormat";
import {
  CLAUDE_COMPACT_POINT_DEFAULT,
  CLAUDE_COMPACT_POINT_KEYS,
  type ClaudeCompactThreadKind,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";

import { useEnvironmentProviders } from "../../state/environments";
import {
  CLAUDE_COMPACT_POINTS,
  type ClaudeCompactPointView,
  claudeCompactPointIndex,
  claudeCompactPointView,
} from "./claudeCompactPoints";
import { useOptionalSettingsScope, useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const ROWS = [
  {
    thread: "normal",
    id: "claude-compact-normal",
    description: msg("Chats you start yourself."),
  },
  {
    thread: "space",
    id: "claude-compact-space",
    description: msg("The main chat of each Space."),
  },
  {
    thread: "delegated",
    id: "claude-compact-delegated",
    description: msg("Threads an agent hands work to."),
  },
] as const satisfies ReadonlyArray<{
  thread: ClaudeCompactThreadKind;
  id: string;
  description: string;
}>;

/** The Providers panel can render without a settings scope, as its tests do; these rows need one. */
export function ClaudeCompactionSettings() {
  return useOptionalSettingsScope() === null ? null : <ScopedClaudeCompactionSettings />;
}

function ScopedClaudeCompactionSettings() {
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProviders();
  // Only a server that knows these settings reports this.
  const compactions = connectedEnvironments.flatMap((environment) =>
    (providersByEnvironment.get(environment.environmentId) ?? []).flatMap((provider) =>
      provider.enabled && provider.claudeCompaction ? [provider.claudeCompaction] : [],
    ),
  );
  if (compactions.length === 0) return null;
  return (
    <SettingsSection id="when-to-compact" title={gt("When to compact")}>
      <p className="max-w-2xl px-3 py-3 text-pretty text-xs leading-normal text-muted-foreground sm:px-4">
        {gt(
          "How full a Claude chat gets before it is summarized. A higher number remembers more but uses more of your plan. Changes apply from each chat's next turn. A model with a smaller limit compacts at its own limit. A project can set its own limit, which applies there until you move the slider. Compact idle threads can still compact an idle chat over 200,000 tokens sooner.",
        )}
      </p>
      {ROWS.map((row) => (
        <CompactPointRow key={row.thread} row={row} compactions={compactions} />
      ))}
    </SettingsSection>
  );
}

function CompactPointRow({
  row,
  compactions,
}: {
  row: (typeof ROWS)[number];
  compactions: Parameters<typeof claudeCompactPointView>[2];
}) {
  const gt = useGT();
  const messages = useMessages();
  const setting = useSearchableSetting()(row.id);
  const key = CLAUDE_COMPACT_POINT_KEYS[row.thread];
  const point = useScopedSettings((settings) => settings[key]);
  const mixed = useScopedSettingsMixed([key]);
  const updateSettings = useUpdateScopedSettings();
  const view = claudeCompactPointView(row.thread, point, compactions);
  const note = compactPointNote(view, gt);
  return (
    <SettingsRow
      {...setting}
      serverScoped
      settingKeys={[key]}
      mixed={mixed}
      description={messages(row.description)}
      status={note}
      resetAction={
        point !== null || mixed ? (
          <SettingResetButton
            ariaLabel={gt("Reset {setting} to default", { setting: setting.title })}
            onClick={() => updateSettings({ [key]: null })}
          />
        ) : null
      }
      control={
        <CompactPointSlider
          id={`${row.id}-slider`}
          label={setting.title}
          view={view}
          mixed={mixed}
          onCommit={(next) => updateSettings({ [key]: next })}
        />
      }
    />
  );
}

function compactPointNote(view: ClaudeCompactPointView, gt: ReturnType<typeof useGT>) {
  switch (view.kind) {
    case "tokens":
      return view.fromClaude ? gt("Set by your Claude settings until you move the slider.") : null;
    case "claude":
      return gt("Your Claude settings leave this to Claude until you move the slider.");
    case "perModel":
      return gt("Your Claude settings set this per model until you move the slider.");
    case "differs":
      return gt("Your Claude providers differ on this until you move the slider.");
    case "off":
      return gt("Auto-compaction is off in your Claude settings, so this has no effect.");
  }
}

function CompactPointSlider({
  id,
  label,
  view,
  mixed,
  onCommit,
}: {
  id: string;
  label: string;
  view: ClaudeCompactPointView;
  mixed: boolean;
  onCommit: (point: number) => void;
}) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const commit = useEffectEvent((index: number) => {
    setDraft(null);
    onCommit(CLAUDE_COMPACT_POINTS[index]!);
  });
  // React's onChange fires for every step of a drag. The native event fires once it is let go, and
  // for each key press and screen reader adjustment.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the DOM change event, which React does not expose, while the slider is mounted
  useEffect(() => {
    const input = inputRef.current;
    const onChange = () => commit(Number(input!.value));
    input?.addEventListener("change", onChange);
    return () => input?.removeEventListener("change", onChange);
  }, []);
  const index =
    draft ??
    claudeCompactPointIndex(
      view.kind === "tokens"
        ? view.at
        : view.kind === "claude"
          ? CLAUDE_COMPACT_POINTS.at(-1)!
          : CLAUDE_COMPACT_POINT_DEFAULT,
    );
  const text =
    draft !== null
      ? formatTokens(CLAUDE_COMPACT_POINTS[draft]!)
      : mixed
        ? gt("Mixed")
        : view.kind === "tokens"
          ? formatTokens(view.at)
          : view.kind === "claude"
            ? gt("Auto", { $context: "Claude chooses when to compact" })
            : view.kind === "perModel" || view.kind === "differs"
              ? gt("Varies")
              : gt("Off");
  // Without one value to show, a thumb on the default would look like one.
  const unset = draft === null && (mixed || view.kind === "perModel" || view.kind === "differs");
  const ratio = index / (CLAUDE_COMPACT_POINTS.length - 1);
  return (
    <div className="flex w-full items-center gap-3 sm:w-64">
      <output
        className="min-w-14 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
        htmlFor={id}
      >
        {text}
      </output>
      <input
        ref={inputRef}
        aria-label={label}
        aria-valuetext={text}
        className="settings-slider min-w-0 flex-1"
        data-unset={unset || undefined}
        disabled={view.kind === "off"}
        id={id}
        max={CLAUDE_COMPACT_POINTS.length - 1}
        min={0}
        onChange={(event) => setDraft(Number(event.currentTarget.value))}
        step={1}
        style={
          {
            "--settings-slider-progress": `${ratio * 100}%`,
            "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
          } as CSSProperties
        }
        type="range"
        value={index}
      />
    </div>
  );
}
