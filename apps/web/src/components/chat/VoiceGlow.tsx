import type { SpeechStreamText, VoiceGlowStyle } from "@t3tools/contracts";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react";
import { memo, useEffect, useRef } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { readVoiceSpectrum, voiceSpectrumBinCount } from "../../speech/voiceSpectrum";
import {
  resolveVoiceGlowCode,
  resolveVoiceGlowStyle,
  voiceGlowColors,
  type Rgb,
} from "../../speech/voiceGlowStyles";
import { VoiceGlowCodeFrame } from "./VoiceGlowCodeFrame";
import { useClientSettings } from "../../hooks/useSettings";

type Phase = VoiceInputState["phase"];

export function voiceGlowActive(phase: Phase) {
  return phase === "recording" || phase === "transcribing" || phase === "post-processing";
}

const FRAME_MS = 1000 / 40;

function gradientAt(colors: readonly Rgb[], position: number): Rgb {
  if (colors.length === 1) return colors[0]!;
  // Wrap back to the first color so the slow drift has no seam.
  const stops = [...colors, colors[0]!];
  const wrapped = ((position % 1) + 1) % 1;
  const scaled = wrapped * (stops.length - 1);
  const index = Math.floor(scaled);
  const mix = scaled - index;
  const from = stops[index]!;
  const to = stops[Math.min(index + 1, stops.length - 1)]!;
  return [
    from[0] + (to[0] - from[0]) * mix,
    from[1] + (to[1] - from[1]) * mix,
    from[2] + (to[2] - from[2]) * mix,
  ];
}

export function voiceGlowHeight(style: VoiceGlowStyle) {
  return Math.round(style.rows * (style.dotSize + style.gap) + 12 + style.glow * 10);
}

type GlowMode = "live" | "thinking" | "demo";

/**
 * Draws the dot-matrix glow. "live" follows the microphone's frequencies, "thinking" is a
 * quiet travelling wave, "demo" fakes a voice for the settings preview. It paints only while
 * mounted with a mode, capped at 40 fps.
 */
export const VoiceGlowCanvas = memo(function VoiceGlowCanvas(props: {
  mode: GlowMode | null;
  level?: number;
  style: VoiceGlowStyle;
  className?: string;
}) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(props.level ?? 0);
  const modeRef = useRef(props.mode);
  const styleRef = useRef(props.style);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest level, mode and look to the running canvas loop without restarting it
  useEffect(() => {
    levelRef.current = props.level ?? 0;
    modeRef.current = props.mode;
    styleRef.current = props.style;
  }, [props.level, props.mode, props.style]);
  const running = props.mode !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a canvas from the live microphone analyser while dictation is active
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!running || !canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let frame = 0;
    let last = 0;
    let heights = new Float32Array(0);
    let spectrum = new Uint8Array(0);
    let colorsFor: VoiceGlowStyle["colors"] | null = null;
    let colors: Rgb[] = [];
    const start = performance.now();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < FRAME_MS) return;
      last = now;
      const style = styleRef.current;
      if (colorsFor !== style.colors) {
        colorsFor = style.colors;
        colors = voiceGlowColors(style, canvas);
      }
      const cell = style.dotSize + style.gap;
      const rows = Math.round(style.rows);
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

      const columns = Math.max(1, Math.floor(width / cell));
      if (heights.length !== columns) heights = new Float32Array(columns);
      const bins = voiceSpectrumBinCount();
      if (spectrum.length !== bins) spectrum = new Uint8Array(bins);
      const mode = modeRef.current;
      const hasSpectrum = mode === "live" && bins > 0 && readVoiceSpectrum(spectrum);
      const t = ((now - start) / 1000) * (reducedMotion ? 0.3 : 1);
      const speed = style.speed;
      // A fake voice for the preview: syllable bursts with pauses.
      const level =
        mode === "demo"
          ? Math.min(1, Math.max(0, Math.sin(t * 2.2) * 0.55 + Math.sin(t * 5.3) * 0.35 + 0.45))
          : Math.min(1, levelRef.current * 1.6);
      const center = (columns - 1) / 2;
      // Speech sits in the lowest ~40% of the bins.
      const usefulBins = Math.max(1, Math.floor(bins * 0.42));

      for (let column = 0; column < columns; column++) {
        const distance =
          style.layout === "center"
            ? Math.abs(column - center) / Math.max(1, center)
            : column / Math.max(1, columns - 1);
        const falloff = style.layout === "center" ? 0.35 : 0.2;
        let target: number;
        if (hasSpectrum) {
          const bin = Math.min(bins - 1, 1 + Math.floor(distance * usefulBins));
          const magnitude = (spectrum[bin] ?? 0) / 255;
          target = Math.pow(magnitude, 1.8) * (1 - distance * falloff);
        } else if (mode === "live" || mode === "demo") {
          const ripple =
            0.5 +
            0.5 *
              Math.sin(column * 0.55 + t * 5.5 * Math.max(0.3, speed)) *
              Math.cos(column * 0.21 - t * 3.1 * Math.max(0.3, speed));
          target = level * (0.35 + 0.65 * ripple) * (1 - distance * (falloff + 0.1));
        } else {
          target = 0.2 + 0.14 * Math.sin(column * 0.18 - t * 3.5 * Math.max(0.2, speed));
        }
        if (mode !== "thinking") target *= style.sensitivity;
        if (reducedMotion) target = Math.min(target, 0.3);
        const current = heights[column] ?? 0;
        heights[column] =
          target > current ? current + (target - current) * 0.6 : current * 0.82 + target * 0.18;
      }

      const offsetY = height - rows * cell - 2;
      const drift = t * 0.04 * speed;
      const dot = style.dotSize;
      const inset = style.gap / 2;
      for (let column = 0; column < columns; column++) {
        const lit = Math.max(1, Math.round(Math.min(1, heights[column] ?? 0) * rows));
        const [r, g, b] = gradientAt(colors, column / columns + drift);
        const x = column * cell + inset;
        if (style.shape === "bar") {
          const top = offsetY + (rows - lit) * cell + inset;
          const bottom = offsetY + rows * cell - inset;
          const fill = context.createLinearGradient(0, top, 0, bottom);
          fill.addColorStop(0, `rgba(${r | 0},${g | 0},${b | 0},${lit === 1 ? 0.16 : 0.25})`);
          fill.addColorStop(1, `rgba(${r | 0},${g | 0},${b | 0},${lit === 1 ? 0.16 : 0.9})`);
          context.fillStyle = fill;
          context.beginPath();
          context.roundRect(x, top, dot, bottom - top, Math.min(dot / 2, 3));
          context.fill();
          continue;
        }
        for (let row = 0; row < lit; row++) {
          const alpha = lit === 1 ? 0.16 : 0.85 - (row / rows) * 0.6;
          context.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
          const y = offsetY + (rows - 1 - row) * cell + inset;
          if (style.shape === "round") {
            context.beginPath();
            context.arc(x + dot / 2, y + dot / 2, dot / 2, 0, Math.PI * 2);
            context.fill();
          } else context.fillRect(x, y, dot, dot);
        }
      }
      if (style.glow > 0) {
        // Bloom: blur the dots back over themselves.
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = "lighter";
        context.globalAlpha = Math.min(1, style.glow);
        context.filter = `blur(${(4 + style.glow * 5) * ratio}px)`;
        context.drawImage(canvas, 0, 0);
        if (style.glow > 1) {
          context.globalAlpha = style.glow - 1;
          context.drawImage(canvas, 0, 0);
        }
        context.restore();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      context.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [running, reducedMotion]);

  return <canvas ref={canvasRef} className={cn("size-full", props.className)} />;
});

/** The glow along the composer's bottom edge, in the look chosen in Settings → Voice. */
export const VoiceGlowVisualizer = memo(function VoiceGlowVisualizer(props: {
  phase: Phase;
  level: number;
}) {
  const settings = useClientSettings((value) => value.voiceGlow);
  const style = resolveVoiceGlowStyle(settings);
  const code = resolveVoiceGlowCode(settings);
  const active = settings.enabled && voiceGlowActive(props.phase);
  const mode = active ? (props.phase === "recording" ? "live" : "thinking") : null;
  return (
    <div
      aria-hidden
      style={{ height: code ? Math.max(96, voiceGlowHeight(style)) : voiceGlowHeight(style) }}
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 -z-10 overflow-hidden rounded-b-2xl transition-opacity duration-500",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      {code ? (
        active ? (
          <VoiceGlowCodeFrame
            code={code}
            mode={mode}
            level={props.level}
            colors={style.colors === "theme" ? [] : style.colors}
          />
        ) : null
      ) : (
        <VoiceGlowCanvas mode={mode} level={props.level} style={style} />
      )}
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
