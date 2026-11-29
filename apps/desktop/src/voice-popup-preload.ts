import { contextBridge, ipcRenderer } from "electron";

import {
  VOICE_POPUP_ACTION_CHANNEL,
  VOICE_POPUP_LEVELS_CHANNEL,
  VOICE_POPUP_STATE_CHANNEL,
} from "./ipc/channels.ts";

contextBridge.exposeInMainWorld("vznVoicePopup", {
  act: (action: unknown) => ipcRenderer.send(VOICE_POPUP_ACTION_CHANNEL, action),
  onState: (listener: (state: unknown) => void) => {
    ipcRenderer.on(VOICE_POPUP_STATE_CHANNEL, (_event, state: unknown) => listener(state));
  },
  onLevels: (listener: (levels: unknown) => void) => {
    ipcRenderer.on(VOICE_POPUP_LEVELS_CHANNEL, (_event, levels: unknown) => listener(levels));
  },
});
