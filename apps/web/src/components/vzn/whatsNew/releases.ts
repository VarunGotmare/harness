import { BlocksIcon, LayersIcon, MicIcon, PanelLeftIcon, PlugIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { msg } from "gt-react";

/**
 * One stop of the tour. `target` is a CSS selector for the element to spotlight; when nothing
 * matches (a collapsed sidebar, a web build without the feature) the card shows centered instead.
 */
export interface WhatsNewStep {
  readonly id: string;
  readonly icon: LucideIcon;
  /** Wrapped in msg() so it is translated; shown through useMessages. */
  readonly title: string;
  readonly body: string;
  readonly target?: string;
  /** A Settings page to open for this step. Steps without one close Settings to show the sidebar. */
  readonly settingsPage?: "/settings/mods" | "/settings/plugins" | "/settings/voice";
}

export interface WhatsNewRelease {
  readonly version: string;
  readonly steps: ReadonlyArray<WhatsNewStep>;
}

/**
 * Release notes shown once after an update, newest first. To author a release, add an entry with
 * the version from apps/desktop/package.json and one step per feature. Anyone who skipped
 * versions sees every release they missed.
 */
export const WHATS_NEW_RELEASES: ReadonlyArray<WhatsNewRelease> = [
  {
    version: "0.4.0",
    steps: [
      {
        id: "spaces",
        icon: LayersIcon,
        title: msg("Spaces"),
        body: msg(
          "A Space is an orchestrator chat on a folder plus the threads it opens. Its threads stay inside the Space, so your chats list stays clean. Start one with + next to Spaces.",
        ),
        target: '[data-tour="spaces"]',
      },
      {
        id: "sidebar-sections",
        icon: PanelLeftIcon,
        title: msg("Sidebar sections"),
        body: msg(
          "Right-click anything at the top of the sidebar to move it into a section, start a new section, or hide it. Your mods sit here too, pinned wherever you like.",
        ),
        target: '[data-tour="sidebar-sections"]',
      },
      {
        id: "mods",
        icon: BlocksIcon,
        title: msg("Mods"),
        body: msg(
          "Build your own pages, panels and themes by describing them to Claude. Turn them on, off, or change them in Settings > Mods.",
        ),
        target: '[data-settings-section="/settings/mods"]',
        settingsPage: "/settings/mods",
      },
      {
        id: "plugins",
        icon: PlugIcon,
        title: msg("Plugins & connectors"),
        body: msg(
          "See and manage the Claude plugins, MCP servers, claude.ai connectors and Claude app extensions on this computer. Changes stay in sync with Claude.",
        ),
        target: '[data-settings-section="/settings/plugins"]',
        settingsPage: "/settings/plugins",
      },
      {
        id: "glow-pill",
        icon: MicIcon,
        title: msg("Glow Pill"),
        body: msg(
          "Talk to VZN from any app. Double-tap Right Option (Right Alt on Windows) to open the Glow Pill, or hold it while you speak. Name a Space, project or chat and your prompt goes there.",
        ),
        target: '#voice-popup, [data-settings-section="/settings/voice"]',
        settingsPage: "/settings/voice",
      },
    ],
  },
];
