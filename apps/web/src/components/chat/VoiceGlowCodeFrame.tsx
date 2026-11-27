import { useGT } from "gt-react";
import { memo, useEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { readVoiceSpectrum, voiceSpectrumBinCount } from "../../speech/voiceSpectrum";

const FRAME_MS = 1000 / 40;
const BINS = 128;

// Generated code runs in an opaque-origin frame (sandbox without allow-same-origin) whose own
// policy forbids every fetch, so it can only draw on its canvas and post errors back.
function frameDocument(code: string) {
  const body = code.replace(/<\/(script)/gi, "<\\/$1");
  // oxlint-disable-next-line t3code/no-untranslated-copy -- markup and script for the sandboxed frame, not user-facing copy
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%}</style></head><body><canvas></canvas><script>
for (const key of ["fetch","XMLHttpRequest","WebSocket","EventSource","Worker","SharedWorker","open","indexedDB","caches","BroadcastChannel","RTCPeerConnection","Request","Image","Audio"]) { try { Object.defineProperty(window, key, { value: undefined, configurable: false }); } catch {} }
const report = (message) => parent.postMessage({ vznGlowError: String(message).slice(0, 300) }, "*");
window.onerror = (message) => { report(message); return true; };
</script><script>
function draw(ctx, width, height, audio, t, colors, state) {
${body}
}
</script><script>
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const state = {};
let failed = typeof draw !== "function";
if (failed) report("The visualizer code has a syntax error.");
window.addEventListener("message", (event) => {
  if (failed || event.source !== parent) return;
  const { bins, level, phase, t, colors } = event.data || {};
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  try { draw(ctx, width, height, { bins, level, phase }, t, colors, state); }
  catch (error) { failed = true; report(error && error.message ? error.message : error); }
});
</script></body></html>`;
}

/** Runs a generated visualizer, feeding it microphone frequencies while `mode` is set. */
export const VoiceGlowCodeFrame = memo(function VoiceGlowCodeFrame(props: {
  code: string;
  mode: "live" | "thinking" | "demo" | null;
  level?: number;
  colors: readonly string[];
  className?: string;
  onError?: (message: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const live = useRef({ level: props.level ?? 0, mode: props.mode, colors: props.colors });
  const onError = useRef(props.onError);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest values to the running frame loop without restarting it
  useEffect(() => {
    live.current = { level: props.level ?? 0, mode: props.mode, colors: props.colors };
    onError.current = props.onError;
  }, [props.level, props.mode, props.colors, props.onError]);
  const running = props.mode !== null;
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for errors posted by the sandboxed visualizer frame
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const message = (event.data as { vznGlowError?: unknown } | null)?.vznGlowError;
      if (typeof message === "string") onError.current?.(message);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- streams microphone frequencies into the sandboxed frame while dictation is active
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = 0;
    const start = performance.now();
    let spectrum = new Uint8Array(0);
    const bins = new Uint8Array(BINS);
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      const target = frameRef.current?.contentWindow;
      if (!target) return;
      const { level, mode, colors } = live.current;
      const t = (now - start) / 1000;
      const count = voiceSpectrumBinCount();
      if (spectrum.length !== count) spectrum = new Uint8Array(count);
      bins.fill(0);
      let loudness = Math.min(1, level * 1.6);
      if (mode === "live" && count > 0 && readVoiceSpectrum(spectrum)) {
        bins.set(spectrum.subarray(0, BINS));
      } else if (mode === "demo") {
        loudness = Math.max(0, Math.sin(t * 2.2) * 0.5 + Math.sin(t * 5.3) * 0.35 + 0.25);
        for (let index = 0; index < BINS; index++)
          bins[index] =
            255 * loudness * Math.exp(-index / 22) * (0.6 + 0.4 * Math.sin(index * 0.7 + t * 9));
      }
      target.postMessage({ bins, level: loudness, phase: mode, t, colors: [...colors] }, "*");
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);

  return (
    <iframe
      ref={frameRef}
      title={gt("Voice visualizer")}
      aria-hidden
      tabIndex={-1}
      sandbox="allow-scripts"
      srcDoc={frameDocument(props.code)}
      // A color scheme that differs from the frame's document paints an opaque backdrop.
      style={{ colorScheme: "normal" }}
      className={cn("pointer-events-none size-full border-0 bg-transparent", props.className)}
    />
  );
});
