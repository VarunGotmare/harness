import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { setCrewMotifRoster } from "../../crewMotifPlayer";
import { useReducedMotion } from "../../lib/reducedMotion";
import { useVisibleThreadShells } from "../../state/entities";
import { leadAgent } from "./agents";
import { trayStatusFor } from "./trayStatus";
import { renderTraySprites, trayIconSize, traySpriteKey } from "./traySprites";
import { useVznAgents } from "./useAgentWorkspace";

/**
 * Keeps the crew's presence outside the window current: the roster crew motifs are drawn from,
 * and on desktop the menu-bar pet's face and the state it animates.
 */
export function CrewPresenceCoordinator() {
  const { agents } = useVznAgents();
  const threads = useVisibleThreadShells();
  const navigate = useNavigate();
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const wantedSprites = useRef<string | null>(null);
  const sentStatus = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the notification coordinator's motif roster, a module registry outside React, in step with the crew
  useEffect(() => {
    setCrewMotifRoster(agents);
  }, [agents]);

  const lead = leadAgent(agents);
  const points = trayIconSize(bridge?.getClientPlatform() ?? "");
  const still = useReducedMotion();
  const spriteKey = traySpriteKey(lead, points, still);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the lead's drawn face to the desktop tray over IPC whenever it changes
  useEffect(() => {
    // The key covers everything the drawing reads, so a re-render with the same lead does nothing.
    if (!bridge?.setTraySprites || wantedSprites.current === spriteKey) return;
    wantedSprites.current = spriteKey;
    if (!lead) {
      void bridge.setTraySprites(null).catch(() => undefined);
      return;
    }
    void renderTraySprites(lead, points, still)
      .then((sprites) =>
        // A newer lead may have been asked for while this one was drawing.
        wantedSprites.current === spriteKey ? bridge.setTraySprites?.(sprites) : undefined,
      )
      .catch(() => {
        // The tray keeps the VZN logo when a face cannot be drawn.
        if (wantedSprites.current === spriteKey) wantedSprites.current = null;
      });
  }, [bridge, spriteKey, lead, points, still]);

  const status = trayStatusFor(threads, agents);
  const statusKey = JSON.stringify(status);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the crew's live state to the desktop tray over IPC when it changes
  useEffect(() => {
    if (!bridge?.setTrayStatus || sentStatus.current === statusKey) return;
    sentStatus.current = statusKey;
    void bridge.setTrayStatus(status).catch(() => {
      sentStatus.current = null;
    });
  }, [bridge, statusKey, status]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for threads picked from the tray menu and routes to them
  useEffect(
    () =>
      bridge?.onTrayOpenThread?.((thread) => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.threadId },
        });
      }),
    [bridge, navigate],
  );

  return null;
}
