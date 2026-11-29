// @effect-diagnostics globalDate:off -- Key timing for the Right Alt gesture runs in Electron callbacks outside any Effect fiber.
// @effect-diagnostics globalTimers:off -- The hold timer runs in Electron callbacks outside any Effect fiber.
import * as Electron from "electron";

import type { DesktopVoicePopupEvent, VoicePopupSettings } from "@t3tools/contracts";

import {
  VOICE_POPUP_ACTION_CHANNEL,
  VOICE_POPUP_EVENT_CHANNEL,
  VOICE_POPUP_LEVELS_CHANNEL,
  VOICE_POPUP_LEVELS_UPDATE_CHANNEL,
  VOICE_POPUP_STATE_CHANNEL,
  VOICE_POPUP_UPDATE_CHANNEL,
} from "../ipc/channels.ts";
import { startRightAltWatcher } from "./RightAltKey.ts";
import { RightAltGestureTracker, type RightAltGesture } from "./rightAltGesture.ts";
import { voicePopupHtml } from "./voicePopupHtml.ts";

/** The `shortcut` value for double-tapping or holding Right Alt (Right Option on Mac). */
const RIGHT_ALT_SHORTCUT = "RightAlt";

/** Room for the pill, the words above it and the destination menu, anchored bottom-right. */
const WIDTH = 460;
const HEIGHT = 420;
const MARGIN = 16;

export interface VoicePopupHost {
  /** Absolute path of the bundled voice-popup-preload.cjs. */
  readonly preloadPath: string;
  /** Absolute path of the bundled RightAltWorker.cjs (Windows). */
  readonly rightAltWorkerPath: string;
  readonly platform: NodeJS.Platform;
  /** The main window, created if it was closed; its renderer does the listening and sending. */
  readonly ensureMain: () => Promise<Electron.BrowserWindow | null>;
}

const ACTIONS = new Set(["submit", "cancel", "input", "menu", "pick", "open-result", "mouse"]);

/**
 * A system-wide shortcut opens a small always-on-top window at the bottom-right of the screen.
 * The window only draws: the main renderer, already connected and signed in, records, routes
 * and sends the prompt, and streams what to draw back through here.
 */
class VoicePopup {
  private window: Electron.BrowserWindow | null = null;
  private registered: string | null = null;
  private stopRightAlt: (() => void) | null = null;
  private holdTimer: ReturnType<typeof setInterval> | null = null;
  private configureGeneration = 0;
  private visible = false;
  private host: VoicePopupHost | null = null;
  /** The main renderer the popup last spoke to; only it may drive the popup. */
  private mainContentsId: number | null = null;

  install(host: VoicePopupHost) {
    if (this.host) return;
    this.host = host;
    Electron.ipcMain.on(VOICE_POPUP_ACTION_CHANNEL, this.onAction);
    Electron.ipcMain.on(VOICE_POPUP_UPDATE_CHANNEL, this.onUpdate);
    Electron.ipcMain.on(VOICE_POPUP_LEVELS_UPDATE_CHANNEL, this.onLevels);
  }

  /** Re-registers the shortcut; false when it could not be set up. */
  configure(settings: VoicePopupSettings): boolean {
    const generation = ++this.configureGeneration;
    if (this.registered) {
      Electron.globalShortcut.unregister(this.registered);
      this.registered = null;
    }
    this.stopRightAlt?.();
    this.stopRightAlt = null;
    this.clearHoldTimer();
    if (!settings.enabled) {
      this.hide();
      return true;
    }
    if (settings.shortcut === RIGHT_ALT_SHORTCUT) {
      this.watchRightAlt(generation);
      return true;
    }
    let ok = false;
    try {
      ok = Electron.globalShortcut.register(settings.shortcut, this.onShortcut);
    } catch {
      ok = false;
    }
    if (ok) this.registered = settings.shortcut;
    return ok;
  }

  private watchRightAlt(generation: number) {
    const host = this.host;
    if (!host) return;
    const tracker = new RightAltGestureTracker();
    void startRightAltWatcher({
      platform: host.platform,
      workerPath: host.rightAltWorkerPath,
      onKey: (event) => {
        const now = Date.now();
        this.onGesture(tracker.key(event, now));
        if (event === "down") {
          this.clearHoldTimer();
          this.holdTimer = setInterval(() => this.onGesture(tracker.tick(Date.now())), 50);
        } else if (event === "up") {
          this.clearHoldTimer();
        }
      },
      onFailure: () => {
        if (this.configureGeneration === generation) this.stopRightAlt = null;
      },
    }).then(
      (stop) => {
        if (this.configureGeneration === generation) this.stopRightAlt = stop;
        else stop();
      },
      () => undefined,
    );
  }

  private clearHoldTimer() {
    if (this.holdTimer) clearInterval(this.holdTimer);
    this.holdTimer = null;
  }

  private onGesture = (gesture: RightAltGesture | null) => {
    if (gesture === "toggle") this.onShortcut();
    else if (gesture === "hold-start" && !this.visible) this.onShortcut();
    else if (gesture === "hold-end" && this.visible) void this.toMain({ type: "submit" });
  };

  private onShortcut = () => {
    void this.toMain(this.visible ? { type: "shortcut" } : { type: "open" }).then((sent) => {
      if (sent && !this.visible) this.show();
    });
  };

  private async toMain(event: DesktopVoicePopupEvent) {
    const main = await this.host?.ensureMain().catch(() => null);
    if (!main || main.isDestroyed()) return false;
    this.mainContentsId = main.webContents.id;
    const send = () => {
      if (!main.isDestroyed()) main.webContents.send(VOICE_POPUP_EVENT_CHANNEL, event);
    };
    if (main.webContents.isLoadingMainFrame()) main.webContents.once("did-finish-load", send);
    else send();
    return true;
  }

  private ensureWindow() {
    if (this.window && !this.window.isDestroyed()) return this.window;
    const host = this.host!;
    const window = new Electron.BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      // A panel takes keys without bringing the main window forward with it.
      ...(host.platform === "darwin" ? { type: "panel" as const } : {}),
      webPreferences: {
        preload: host.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    window.setAlwaysOnTop(true, "floating");
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("closed", () => {
      if (this.window === window) this.window = null;
      this.visible = false;
    });
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(voicePopupHtml())}`);
    this.window = window;
    return window;
  }

  private show() {
    const window = this.ensureWindow();
    const cursor = Electron.screen.getCursorScreenPoint();
    const { workArea } = Electron.screen.getDisplayNearestPoint(cursor);
    window.setBounds({
      x: workArea.x + workArea.width - WIDTH - MARGIN,
      y: workArea.y + workArea.height - HEIGHT - MARGIN,
      width: WIDTH,
      height: HEIGHT,
    });
    // Clicks on the empty corners fall through to whatever is underneath.
    window.setIgnoreMouseEvents(true, { forward: true });
    this.visible = true;
    window.show();
    window.focus();
  }

  private hide() {
    this.visible = false;
    const window = this.window;
    if (!window || window.isDestroyed() || !window.isVisible()) return;
    window.hide();
  }

  private fromPopup(event: Electron.IpcMainEvent) {
    const window = this.window;
    return Boolean(
      window &&
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame,
    );
  }

  private fromMain(event: Electron.IpcMainEvent) {
    return (
      this.mainContentsId !== null &&
      event.sender.id === this.mainContentsId &&
      event.senderFrame === event.sender.mainFrame
    );
  }

  private onAction = (event: Electron.IpcMainEvent, action: unknown) => {
    if (!this.fromPopup(event)) return;
    if (typeof action !== "object" || action === null) return;
    const type = (action as { type?: unknown }).type;
    if (typeof type !== "string" || !ACTIONS.has(type)) return;
    if (type === "mouse") {
      const inside = (action as { inside?: unknown }).inside === true;
      this.window?.setIgnoreMouseEvents(!inside, { forward: true });
      return;
    }
    void this.toMain(action as DesktopVoicePopupEvent);
  };

  private onUpdate = (event: Electron.IpcMainEvent, state: unknown) => {
    if (!this.fromMain(event) || typeof state !== "object" || state === null) return;
    if ((state as { visible?: unknown }).visible !== true) {
      this.hide();
      return;
    }
    const window = this.ensureWindow();
    const send = () => {
      if (!window.isDestroyed()) window.webContents.send(VOICE_POPUP_STATE_CHANNEL, state);
    };
    if (window.webContents.isLoadingMainFrame()) window.webContents.once("did-finish-load", send);
    else send();
  };

  private onLevels = (event: Electron.IpcMainEvent, levels: unknown) => {
    const window = this.window;
    if (!this.visible || !window || window.isDestroyed() || !Array.isArray(levels)) return;
    if (!this.fromMain(event)) return;
    window.webContents.send(VOICE_POPUP_LEVELS_CHANNEL, levels.slice(0, 128));
  };
}

export const voicePopup = new VoicePopup();
