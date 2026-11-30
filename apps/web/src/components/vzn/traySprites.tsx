import type { DesktopTrayFrame, DesktopTraySprites } from "@t3tools/contracts";
import { renderToStaticMarkup } from "react-dom/server";

import { AgentFace } from "./AgentFace";
import { AGENT_STATE_TONE, type AgentState, type VznAgent } from "./agents";

/** Working frames bob up, level, down, level; needs-you waves left and right. */
const BOB_OFFSETS = [0, -1, 0, 1] as const;
const WAVE_DEGREES = [-12, 12] as const;

// The face's colours come from theme variables, which an SVG drawn into a canvas cannot read.
const THEME_COLOURS: ReadonlyArray<readonly [string, string]> = [
  ["var(--color-black)", "#000000"],
  ["var(--color-white)", "#ffffff"],
  ["var(--color-background)", "#000000"],
];

/** The tray icon's edge in points: 16 in the Windows tray, 18 in the macOS menu bar. */
export function trayIconSize(platform: string): number {
  return platform === "win32" ? 16 : 18;
}

// The key travels over IPC, so a portrait spec is folded into a short hash.
function hashKey(parts: ReadonlyArray<unknown>): string {
  const text = JSON.stringify(parts);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${String(parts[2]).slice(0, 64)}:${parts[0] as number}:${hash.toString(16)}:${text.length}`;
}

/** What a sprite set depends on, so an unchanged lead is never drawn or sent twice. */
export function traySpriteKey(agent: VznAgent | undefined, size: number, still = false): string {
  if (!agent) return `none:${size}`;
  return hashKey([
    size,
    still,
    agent.name,
    agent.hex,
    agent.faceId,
    agent.shapeId,
    agent.accessoryId,
    agent.portraitSpec ?? null,
    agent.faceShape,
  ]);
}

function faceSvg(agent: VznAgent, state: AgentState): string {
  // Static markup, not a second React root: this runs from an effect, mid-commit.
  let markup = renderToStaticMarkup(<AgentFace agent={agent} state={state} size={64} />);
  for (const [variable, colour] of THEME_COLOURS) markup = markup.replaceAll(variable, colour);
  return markup.includes("xmlns=")
    ? markup
    : markup.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
}

async function loadSvg(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  return image;
}

interface Pose {
  readonly dy?: number;
  readonly rotate?: number;
  readonly squash?: boolean;
  readonly alpha?: number;
  readonly dot?: string;
  readonly sleepy?: boolean;
}

function drawFrame(image: HTMLImageElement, points: number, scale: number, pose: Pose): string {
  const edge = points * scale;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = edge;
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.imageSmoothingEnabled = false;
  const unit = scale;
  // Leave a point of headroom so the bob never clips at the edge.
  const face = edge - 2 * unit;
  context.save();
  context.globalAlpha = pose.alpha ?? 1;
  context.translate(edge / 2, edge / 2 + (pose.dy ?? 0) * unit);
  if (pose.rotate) context.rotate((pose.rotate * Math.PI) / 180);
  const height = pose.squash ? face * 0.82 : face;
  context.drawImage(image, -face / 2, -face / 2 + (face - height), face, height);
  context.restore();
  if (pose.sleepy) {
    // A tiny "z" in the corner, two points wide.
    context.fillStyle = "#9a9aa0";
    const z = Math.max(1, Math.round(unit));
    const x = edge - 4 * z;
    context.fillRect(x, 0, 3 * z, z);
    context.fillRect(x + z, z, z, z);
    context.fillRect(x, 2 * z, 3 * z, z);
  }
  if (pose.dot) {
    const radius = 2.5 * unit;
    context.fillStyle = "#000000";
    context.beginPath();
    context.arc(
      edge - radius - unit * 0.5,
      edge - radius - unit * 0.5,
      radius + unit * 0.75,
      0,
      Math.PI * 2,
    );
    context.fill();
    context.fillStyle = pose.dot;
    context.beginPath();
    context.arc(edge - radius - unit * 0.5, edge - radius - unit * 0.5, radius, 0, Math.PI * 2);
    context.fill();
  }
  return canvas.toDataURL("image/png");
}

function frame(image: HTMLImageElement, points: number, pose: Pose): DesktopTrayFrame {
  return { x1: drawFrame(image, points, 1, pose), x2: drawFrame(image, points, 2, pose) };
}

/**
 * Draws the lead's face for each tray state as small PNG frames for the desktop tray.
 * `still` (the Motion setting or the OS asking for less motion) draws one frame per state.
 */
export async function renderTraySprites(
  agent: VznAgent,
  points: number,
  still = false,
): Promise<DesktopTraySprites> {
  const [idle, working, needsYou, blocked] = await Promise.all(
    (["idle", "working", "needs-you", "blocked"] as const).map((state) =>
      loadSvg(faceSvg(agent, state)),
    ),
  );
  return {
    key: traySpriteKey(agent, points, still),
    idle: frame(idle!, points, {}),
    blink: frame(idle!, points, still ? {} : { squash: true }),
    sleep: frame(idle!, points, { alpha: 0.5, sleepy: true }),
    working: (still ? [0] : BOB_OFFSETS).map((dy) => frame(working!, points, { dy })),
    needsYou: (still ? [0] : WAVE_DEGREES).map((rotate) =>
      frame(needsYou!, points, { rotate, dot: AGENT_STATE_TONE["needs-you"] }),
    ),
    blocked: frame(blocked!, points, { dot: AGENT_STATE_TONE.blocked }),
  };
}
