import {
  type ArtifactPinProbe,
  artifactPinProbeMessage,
  readArtifactPinProbe,
} from "@t3tools/shared/artifactPin";

import { randomUUID } from "~/lib/utils";

const PROBE_TIMEOUT_MS = 400;

/** Asks the sandboxed page what is at a point. Only the frame's own window can answer. */
export function probeArtifactFrame(
  frame: HTMLIFrameElement,
  viewportX: number,
  viewportY: number,
): Promise<ArtifactPinProbe | null> {
  const target = frame.contentWindow;
  if (target === null) return Promise.resolve(null);
  const id = randomUUID();
  return new Promise((resolve) => {
    const done = (probe: ArtifactPinProbe | null) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(probe);
    };
    const onMessage = (event: MessageEvent) => {
      // Artifact frames never get allow-same-origin, so their messages come from an opaque origin.
      if (event.source !== target || event.origin !== "null") return;
      const probe = readArtifactPinProbe(event.data, id);
      if (probe !== undefined) done(probe);
    };
    const timer = setTimeout(() => done(null), PROBE_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    target.postMessage(artifactPinProbeMessage(id, viewportX, viewportY), "*");
  });
}
