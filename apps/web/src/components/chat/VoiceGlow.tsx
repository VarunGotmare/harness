import type { SpeechStreamText } from "@t3tools/contracts";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react";
import { memo, useEffect, useRef } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { readVoiceSpectrum, voiceSpectrumBinCount } from "../../speech/voiceSpectrum";

type Phase = VoiceInputState["phase"];

export function voiceGlowActive(phase: Phase) {
  return phase === "recording" || phase === "transcribing" || phase === "post-processing";
}

const CELL = 6;
const DOT = 4;
const ROWS = 8;
const FRAME_MS = 1000 / 40;
// Cyan, violet, orange, pink, then back to cyan so the slow drift wraps without a seam.
const STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [34, 211, 238],
  [167, 139, 250],
  [251, 146, 60],
  [244, 114, 182],
  [34, 211, 238],
];

function colorAt(position: number): readonly [number, number, number] {
  const wrapped = ((position % 1) + 1) % 1;
  const scaled = wrapped * (STOPS.length - 1);
  const index = Math.floor(scaled);
  const mix = scaled - index;
  const from = STOPS[index]!;
  const to = STOPS[Math.min(index + 1, STOPS.length - 1)]!;
  return [
    from[0] + (to[0] - from[0]) * mix,
    from[1] + (to[1] - from[1]) * mix,
    from[2] + (to[2] - from[2]) * mix,
  ];
}

/**
 * A dot-matrix glow along the composer's bottom edge. Columns follow the microphone's
 * frequencies while recording and settle into a slow low wave while the transcript finishes.
 * It only paints while dictation is active, capped at 40 fps.
 */
export const VoiceGlowVisualizer = memo(function VoiceGlowVisualizer(props: {
  phase: Phase;
  level: number;
}) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(props.level);
  const phaseRef = useRef(props.phase);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest level and phase to the running canvas loop without restarting it
  useEffect(() => {
    levelRef.current = props.level;
    phaseRef.current = props.phase;
  }, [props.level, props.phase]);
  const active = voiceGlowActive(props.phase);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a canvas from the live microphone analyser while dictation is active
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!active || !canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let frame = 0;
    let last = 0;
    let heights = new Float32Array(0);
    let spectrum = new Uint8Array(0);
    const start = performance.now();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < FRAME_MS) return;
      last = now;
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (
        canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)
      ) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const columns = Math.max(1, Math.floor(width / CELL));
      if (heights.length !== columns) heights = new Float32Array(columns);
      const bins = voiceSpectrumBinCount();
      if (spectrum.length !== bins) spectrum = new Uint8Array(bins);
      const live = phaseRef.current === "recording";
      const hasSpectrum = live && bins > 0 && readVoiceSpectrum(spectrum);
      const level = Math.min(1, levelRef.current * 1.6);
      const t = (now - start) / 1000;
      const center = (columns - 1) / 2;
      // Speech sits in the lowest ~40% of the bins; mirror them out from the middle.
      const usefulBins = Math.max(1, Math.floor(bins * 0.42));

      for (let column = 0; column < columns; column++) {
        const distance = Math.abs(column - center) / Math.max(1, center);
        let target: number;
        if (hasSpectrum) {
          const bin = Math.min(bins - 1, 1 + Math.floor(distance * usefulBins));
          const magnitude = (spectrum[bin] ?? 0) / 255;
          target = Math.pow(magnitude, 1.8) * (1 - distance * 0.35);
        } else if (live) {
          const ripple =
            0.5 + 0.5 * Math.sin(column * 0.55 + t * 5.5) * Math.cos(column * 0.21 - t * 3.1);
          target = level * (0.35 + 0.65 * ripple) * (1 - distance * 0.45);
        } else {
          // Thinking: a quiet travelling wave while the final transcript arrives.
          target = 0.2 + 0.14 * Math.sin(column * 0.18 - t * 3.5);
        }
        if (reducedMotion) target = Math.min(target, 0.3);
        const current = heights[column] ?? 0;
        heights[column] =
          target > current ? current + (target - current) * 0.6 : current * 0.82 + target * 0.18;
      }

      const offsetY = height - ROWS * CELL;
      const drift = t * 0.04;
      for (let column = 0; column < columns; column++) {
        const lit = Math.max(1, Math.round(Math.min(1, heights[column] ?? 0) * ROWS));
        const [r, g, b] = colorAt(column / columns + drift);
        for (let row = 0; row < lit; row++) {
          const alpha = lit === 1 ? 0.16 : 0.85 - (row / ROWS) * 0.6;
          context.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
          context.fillRect(column * CELL + 1, offsetY + (ROWS - 1 - row) * CELL + 1, DOT, DOT);
        }
      }
      // Bloom: blur the dots back over themselves.
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalCompositeOperation = "lighter";
      context.globalAlpha = 0.9;
      context.filter = `blur(${9 * ratio}px)`;
      context.drawImage(canvas, 0, 0);
      context.restore();
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      context.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [active, reducedMotion]);

  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-20 overflow-hidden rounded-b-2xl transition-opacity duration-500",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      <canvas ref={canvasRef} className="size-full" />
    </div>
  );
});

const WORD_PATTERN = /(\s+)/;

/** Keys follow word position, so a word only animates when first heard, not when it firms up. */
function Words(props: { committed: string; tentative: string }) {
  let position = 0;
  return `${props.committed}${props.tentative}`.split(WORD_PATTERN).map((part) => {
    const start = position;
    const firm = start < props.committed.length;
    position += part.length;
    if (part.trim() === "") return part;
    return (
      <span
        key={`word-${start}`}
        className={cn(
          "animate-voice-word-in transition-colors duration-300",
          firm ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {part}
      </span>
    );
  });
}

/**
 * Live words in the composer while dictating: a "Listening…" placeholder until speech is
 * heard, then each word fades in where it lands, then "Thinking…" while the transcript settles.
 */
export function VoiceLiveTranscript(props: {
  phase: Phase;
  preview: SpeechStreamText | null;
  /** True when the draft is empty and the transcript takes the editor's place. */
  replacesEditor: boolean;
}) {
  const gt = useGT();
  if (!voiceGlowActive(props.phase)) return null;
  const committed = props.preview?.committed ?? "";
  const tentative = props.preview?.tentative ?? "";
  const heard = (committed + tentative).trim().length > 0;
  const thinking = props.phase !== "recording";

  return (
    <div
      aria-label={gt("Live transcription")}
      className={cn(
        "flex flex-col-reverse overflow-y-auto font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,var(--text-sm)) leading-relaxed break-words whitespace-pre-wrap",
        props.replacesEditor ? "max-h-52 min-h-[calc(2lh)]" : "mt-1 max-h-32",
      )}
    >
      <div>
        {heard ? <Words committed={committed} tentative={tentative} /> : null}
        {!heard || thinking ? (
          <span className={cn("voice-glow-shimmer select-none", heard && "ms-1.5")}>
            {thinking ? gt("Thinking…") : gt("Listening…")}
          </span>
        ) : null}
      </div>
    </div>
  );
}
