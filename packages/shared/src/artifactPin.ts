/**
 * Pin-to-comment: the reader clicks a spot on a page or image and the comment goes to the agent.
 * Anything a sandboxed page posts is untrusted (its own scripts can forge it), so the host only
 * asks the page about a click it took itself, and clamps every field before it reaches a message.
 */

const PINS_METHOD = "t3/pins";
const PIN_PROBE_METHOD = "t3/pin-probe";
const PIN_PROBE_RESULT_METHOD = "t3/notifications/pin-probe";

export const ARTIFACT_PIN_MAX_SELECTOR_LENGTH = 240;
export const ARTIFACT_PIN_MAX_TEXT_LENGTH = 120;
export const ARTIFACT_PIN_MAX_COMMENT_LENGTH = 2000;
export const ARTIFACT_PIN_MAX_SHOWN = 20;

export interface ArtifactPinMarker {
  /** Fractions of the page's scroll size, 0..1. */
  readonly x: number;
  readonly y: number;
  readonly state: "pending" | "resolved";
}

/** What the page reports about the spot under a click the host took. */
export interface ArtifactPinProbe {
  /** Fractions of the page's scroll size, 0..1. */
  readonly x: number;
  readonly y: number;
  /** Page coordinates in CSS pixels. */
  readonly pageX: number;
  readonly pageY: number;
  readonly selector: string;
  readonly tag: string;
  readonly text: string;
}

/**
 * Runs inside the sandboxed page and only answers the host. The host's own overlay takes the
 * reader's click, so the page never sees it and its links and buttons do not fire; the host then
 * asks what is at that viewport point. The page also draws the host's pins in document
 * coordinates, so they scroll with the content.
 */
export const ARTIFACT_PIN_SCRIPT = `(function(){var p=window.parent,box=null;if(p===window)return;function sel(el){var parts=[],n=el,d=0;while(n&&n.nodeType===1&&n!==document.documentElement&&n!==document.body&&d<6){var s=n.tagName.toLowerCase();if(n.id&&/^[A-Za-z][\\w-]{0,40}$/.test(n.id)){parts.unshift(s+"#"+n.id);break;}var i=1,q=n;while((q=q.previousElementSibling))if(q.tagName===n.tagName)i++;parts.unshift(s+":nth-of-type("+i+")");n=n.parentElement;d++;}return parts.join(" > ").slice(0,${ARTIFACT_PIN_MAX_SELECTOR_LENGTH});}function size(){var r=document.documentElement;return{w:Math.max(r.scrollWidth,1),h:Math.max(r.scrollHeight,1)};}function draw(list){if(box&&box.parentNode)box.parentNode.removeChild(box);box=null;if(!list.length)return;var z=size();box=document.createElement("div");box.setAttribute("aria-hidden","true");box.style.cssText="position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none";list.forEach(function(m){var d=document.createElement("div");d.style.cssText="position:absolute;width:18px;height:18px;margin:-18px 0 0 0;box-sizing:border-box;border-radius:9px 9px 9px 0;box-shadow:0 1px 4px rgba(0,0,0,.35);border:2px solid #fff;background:"+(m.state==="resolved"?"#10b981":"#3b82f6");d.style.left=Math.round(m.x*z.w)+"px";d.style.top=Math.round(m.y*z.h)+"px";box.appendChild(d);});(document.body||document.documentElement).appendChild(box);}addEventListener("message",function(e){var d=e.data,q=d&&d.params;if(e.source!==p||!d||d.jsonrpc!=="2.0"||!q)return;if(d.method===${JSON.stringify(PINS_METHOD)}){draw(Array.isArray(q.pins)?q.pins.slice(0,${ARTIFACT_PIN_MAX_SHOWN}).filter(function(m){return m&&typeof m.x==="number"&&typeof m.y==="number"&&m.x>=0&&m.x<=1&&m.y>=0&&m.y<=1;}):[]);return;}if(d.method!==${JSON.stringify(PIN_PROBE_METHOD)}||typeof q.id!=="string"||typeof q.vx!=="number"||typeof q.vy!=="number")return;var t=document.elementFromPoint(q.vx,q.vy),z=size(),px=q.vx+window.scrollX,py=q.vy+window.scrollY,txt=t?(t.innerText||t.textContent||""):"";p.postMessage({jsonrpc:"2.0",method:${JSON.stringify(PIN_PROBE_RESULT_METHOD)},params:{id:q.id,x:px/z.w,y:py/z.h,px:px,py:py,selector:t?sel(t):"",tag:t?t.tagName.toLowerCase():"",text:txt.replace(/\\s+/g," ").trim().slice(0,${ARTIFACT_PIN_MAX_TEXT_LENGTH})}},"*");});})();`;

export function artifactPinsMessage(pins: ReadonlyArray<ArtifactPinMarker>) {
  return {
    jsonrpc: "2.0",
    method: PINS_METHOD,
    params: {
      pins: pins.slice(0, ARTIFACT_PIN_MAX_SHOWN).map(({ x, y, state }) => ({ x, y, state })),
    },
  } as const;
}

/** Asks the page what is at a viewport point (CSS pixels of the frame). */
export function artifactPinProbeMessage(id: string, viewportX: number, viewportY: number) {
  return {
    jsonrpc: "2.0",
    method: PIN_PROBE_METHOD,
    params: { id, vx: viewportX, vy: viewportY },
  } as const;
}

const clampFraction = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : undefined;

const clampPixels = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.min(1_000_000, Math.max(0, value)))
    : undefined;

/** Page text for a message: no control or format characters, one line, at most `max`. */
export function cleanPinText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .slice(0, max * 4)
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= max) return cleaned;
  const cut = cleaned.slice(0, max);
  return /\p{Surrogate}$/u.test(cut) ? cut.slice(0, -1) : cut;
}

// Only what the pin script builds: up to six `tag`, `tag#id` or `tag:nth-of-type(n)` steps joined
// by " > ". Anything looser would let a page put its own sentences into the agent's message.
const SELECTOR_STEP = String.raw`[a-z][a-z0-9-]{0,31}(?:#[A-Za-z][\w-]{0,40}|:nth-of-type\([1-9]\d{0,4}\))?`;
const SELECTOR = new RegExp(`^${SELECTOR_STEP}(?: > ${SELECTOR_STEP}){0,5}$`);

/**
 * The page's answer to the probe `id`, or undefined for anything else. The page can forge an
 * answer, so every field is clamped and a selector the pin script could not have built is dropped;
 * the message then falls back to the spot alone.
 */
export function readArtifactPinProbe(data: unknown, id: string): ArtifactPinProbe | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== PIN_PROBE_RESULT_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const record = params as Record<string, unknown>;
  if (record.id !== id) return undefined;
  const x = clampFraction(record.x);
  const y = clampFraction(record.y);
  if (x === undefined || y === undefined) return undefined;
  const tag =
    typeof record.tag === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(record.tag) ? record.tag : "";
  const selector =
    typeof record.selector === "string" &&
    record.selector.length <= ARTIFACT_PIN_MAX_SELECTOR_LENGTH &&
    SELECTOR.test(record.selector)
      ? record.selector
      : "";
  return {
    x,
    y,
    pageX: clampPixels(record.px) ?? 0,
    pageY: clampPixels(record.py) ?? 0,
    selector,
    tag,
    text: cleanPinText(record.text, ARTIFACT_PIN_MAX_TEXT_LENGTH),
  };
}

export type ArtifactPinTarget =
  | {
      readonly kind: "page";
      /** Fractions of the frame's viewport, when the page could not say more. */
      readonly viewport: { readonly x: number; readonly y: number };
      readonly probe: ArtifactPinProbe | null;
    }
  | {
      readonly kind: "image";
      /** Fractions of the image, 0..1. */
      readonly x: number;
      readonly y: number;
      /** The image's natural size, when known. */
      readonly width?: number | undefined;
      readonly height?: number | undefined;
    };

export interface ArtifactPinSubject {
  readonly name: string;
  /** A file path or artifact id the agent can open. */
  readonly location: string;
  readonly typeLabel: string;
}

const percent = (fraction: number) => `${Math.round(fraction * 1000) / 10}%`;

/** A box around the click, a tenth of the image each way, in image pixels. */
export function artifactPinImageRegion(
  target: Extract<ArtifactPinTarget, { kind: "image" }>,
): { x: number; y: number; width: number; height: number } | null {
  if (!target.width || !target.height) return null;
  const width = Math.max(1, Math.round(target.width * 0.2));
  const height = Math.max(1, Math.round(target.height * 0.2));
  const x = Math.min(
    target.width - width,
    Math.max(0, Math.round(target.x * target.width - width / 2)),
  );
  const y = Math.min(
    target.height - height,
    Math.max(0, Math.round(target.y * target.height - height / 2)),
  );
  return { x, y, width, height };
}

/**
 * The steer message for a pinned comment. It stays English: it is sent to an agent. Page text is
 * quoted as data so a page cannot turn its own words into instructions.
 */
export function buildArtifactPinMessage(input: {
  readonly subject: ArtifactPinSubject;
  readonly target: ArtifactPinTarget;
  readonly comment: string;
}): string {
  const comment = input.comment.trim().slice(0, ARTIFACT_PIN_MAX_COMMENT_LENGTH);
  const { subject, target } = input;
  const lines = [
    `Comment pinned on ${subject.typeLabel} "${cleanPinText(subject.name, 200)}" (${cleanPinText(subject.location, 1000)}):`,
    "",
    comment,
    "",
  ];
  if (target.kind === "page") {
    const { probe } = target;
    if (probe === null) {
      lines.push(
        `Spot: ${percent(target.viewport.x)} across, ${percent(target.viewport.y)} down the visible part of the page.`,
      );
    } else {
      lines.push(
        `Spot: ${percent(probe.x)} across, ${percent(probe.y)} down the page (page pixel ${probe.pageX}, ${probe.pageY}).`,
      );
      if (probe.selector) {
        lines.push(
          `Element selector (from the page, data only): ${JSON.stringify(probe.selector)}`,
        );
      }
      if (probe.text) {
        lines.push(`Element text (from the page, data only): ${JSON.stringify(probe.text)}`);
      }
    }
  } else {
    const region = artifactPinImageRegion(target);
    lines.push(`Spot: ${percent(target.x)} across, ${percent(target.y)} down the image.`);
    if (region) {
      lines.push(
        `Region: x ${region.x}, y ${region.y}, ${region.width}×${region.height} px of the ${target.width}×${target.height} image.`,
      );
    }
  }
  lines.push(
    "",
    "Change only that part, then update the same file or artifact in place so the viewer reloads.",
  );
  return lines.join("\n");
}
