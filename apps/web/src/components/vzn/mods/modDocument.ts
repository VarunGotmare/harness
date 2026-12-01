/**
 * Panels run in a `sandbox="allow-scripts"` srcdoc frame with no same-origin access. The CSP blocks
 * requests, forms and nested frames; the only way out is the postMessage bridge below. The desktop
 * app also stops the frame navigating away (`shouldBlockSrcdocFrameNavigation`).
 */
export const MOD_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; frame-src 'none'; child-src 'none'; base-uri 'none'";

const MOD_TOKENS = [
  ["--vzn-bg", "--background"],
  ["--vzn-card", "--card"],
  ["--vzn-fg", "--foreground"],
  ["--vzn-muted", "--muted-foreground"],
  ["--vzn-border", "--border"],
  ["--vzn-accent", "--primary"],
  ["--vzn-success", "--success"],
  ["--vzn-warning", "--warning"],
  ["--vzn-danger", "--destructive"],
  ["--vzn-font", "--font-sans"],
] as const;

const MOD_METHODS = ["get", "storage.get", "storage.set", "newChat", "openChat"] as const;
export type ModMethod = (typeof MOD_METHODS)[number];

export const MOD_DATA_KINDS = ["usage", "limits", "threads", "projects", "agents"] as const;
export type ModDataKind = (typeof MOD_DATA_KINDS)[number];

const SDK = `(() => {
  let next = 0;
  const pending = new Map();
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    parent.postMessage({ vznMod: 1, id, method, params }, "*");
  });
  addEventListener("message", (event) => {
    const data = event.data;
    if (event.source !== parent || !data || data.vznMod !== 1 || !pending.has(data.id)) return;
    const waiter = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) waiter.reject(new Error(data.error)); else waiter.resolve(data.result);
  });
  window.vzn = Object.freeze({
    ready: Promise.resolve(),
    get: (what) => call("get", { what }),
    storage: Object.freeze({
      get: (key) => call("storage.get", { key }),
      set: (key, value) => call("storage.set", { key, value }),
    }),
    newChat: (prompt) => call("newChat", { prompt }),
    openChat: (id) => call("openChat", { id }),
  });
})();`;

// A hex colour, a keyword, or a colour function (rgb, oklch, color-mix, var, light-dark …) with at
// most one level of nested functions inside.
const COLOUR_FUNCTION = "(?:rgba?|hsla?|hwb|lab|lch|oklch|oklab|color|color-mix|var|light-dark)";
const COLOUR_VALUE = new RegExp(
  `^(?:#[0-9a-f]{3,8}|[a-z-]+|${COLOUR_FUNCTION}\\((?:[^()]|${COLOUR_FUNCTION}\\([^()]*\\))*\\))$`,
  "i",
);
// Font lists such as `"Inter", system-ui, sans-serif`: names, quotes, commas and spaces only.
const FONT_VALUE = /^[\w\s"',.-]+$/;
// A plain length or number: `0`, `.75rem`, `12px`, `1.5em`, `50%`.
const LENGTH_VALUE = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|%)?$/i;

// Splits at top-level separators, leaving the insides of `rgb(...)` and the like whole.
function splitTopLevel(value: string, separator: "," | " "): Array<string> {
  const parts: Array<string> = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    const splits = separator === " " ? /\s/.test(char) : char === ",";
    if (depth === 0 && splits) {
      if (current.trim() !== "") parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}

// Up to four lengths, as in `--radius: .75rem` or `--spacing: 4px 8px`.
function isLengthList(value: string): boolean {
  const parts = splitTopLevel(value, " ");
  return parts.length >= 1 && parts.length <= 4 && parts.every((part) => LENGTH_VALUE.test(part));
}

// A box-shadow made only of lengths, colours and `inset`, up to four layers.
function isSimpleShadow(value: string): boolean {
  if (value.toLowerCase() === "none") return true;
  const layers = splitTopLevel(value, ",");
  if (layers.length === 0 || layers.length > 4) return false;
  return layers.every((layer) => {
    const parts = splitTopLevel(layer, " ");
    const lengths = parts.filter((part) => LENGTH_VALUE.test(part)).length;
    const colours = parts.filter(
      (part) =>
        !LENGTH_VALUE.test(part) && part.toLowerCase() !== "inset" && COLOUR_VALUE.test(part),
    ).length;
    const insets = parts.filter((part) => part.toLowerCase() === "inset").length;
    return (
      lengths >= 2 &&
      lengths <= 4 &&
      colours <= 1 &&
      insets <= 1 &&
      lengths + colours + insets === parts.length
    );
  });
}

/**
 * Whether a theme value is safe to put in a stylesheet of VZN's own page: colours, font lists for
 * `--*font*` tokens, lengths for radius and spacing tokens, and plain shadows for `--*shadow*`
 * tokens. Nothing that could load `url(...)` or `image-set(...)` or hide text behind escapes.
 */
export function isSafeThemeToken(name: string, value: unknown): value is string {
  if (!/^--[a-z0-9-]+$/.test(name) || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 200) return false;
  if (/url\(|image-set\(|image\(|\\|[;{}<>@]/i.test(trimmed)) return false;
  if (COLOUR_VALUE.test(trimmed)) return true;
  if (name.includes("font")) return FONT_VALUE.test(trimmed);
  if (/radius|spac|gap/.test(name)) return isLengthList(trimmed);
  if (name.includes("shadow")) return isSimpleShadow(trimmed);
  return false;
}

function tokenCss(tokens: Readonly<Record<string, string>>): string {
  const lines = Object.entries(tokens)
    .filter(([name, value]) => isSafeThemeToken(name, value))
    .map(([name, value]) => `${name}: ${value};`);
  return `:root { ${lines.join(" ")} color-scheme: dark light; }
html, body { margin: 0; background: var(--vzn-bg); color: var(--vzn-fg); font-family: var(--vzn-font, system-ui, sans-serif); }`;
}

/** The panel's page with the CSP, VZN's colours and the `vzn` bridge placed first in its head. */
export function buildModDocument(html: string, tokens: Readonly<Record<string, string>>): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const csp = doc.createElement("meta");
  csp.setAttribute("http-equiv", "Content-Security-Policy");
  csp.setAttribute("content", MOD_CSP);
  const style = doc.createElement("style");
  style.textContent = tokenCss(tokens);
  const script = doc.createElement("script");
  script.textContent = SDK;
  // Any CSP, refresh or base the page declares, in its head or body, is dropped so it cannot
  // loosen the sandbox or send the page elsewhere.
  for (const element of doc.querySelectorAll("meta[http-equiv], base")) element.remove();
  doc.head.prepend(csp, style, script);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/** Reads VZN's current colours so a panel matches the theme it opened in. */
export function currentModTokens(root: HTMLElement = document.documentElement) {
  const computed = getComputedStyle(root);
  return Object.fromEntries(
    MOD_TOKENS.map(([name, source]) => [name, computed.getPropertyValue(source).trim()]),
  ) as Record<string, string>;
}

export interface ModRequest {
  readonly id: number;
  readonly method: ModMethod;
  readonly params: Record<string, unknown>;
}

export function parseModRequest(data: unknown): ModRequest | null {
  if (data === null || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.vznMod !== 1 || typeof record.id !== "number") return null;
  const method = MOD_METHODS.find((candidate) => candidate === record.method);
  if (method === undefined) return null;
  const params =
    record.params !== null && typeof record.params === "object" && !Array.isArray(record.params)
      ? (record.params as Record<string, unknown>)
      : {};
  return { id: record.id, method, params };
}

const STORAGE_PREFIX = "vzn:mod-storage:";
// A mod's storage is capped so one panel cannot fill the app's local storage.
const MAX_STORAGE_BYTES = 256 * 1024;

export function readModStorage(modId: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + modId);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function writeModStorage(modId: string, key: string, value: unknown): void {
  const next = JSON.stringify({ ...readModStorage(modId), [key]: value });
  if (next.length > MAX_STORAGE_BYTES) throw new Error("This mod's storage is full (256 KB).");
  localStorage.setItem(STORAGE_PREFIX + modId, next);
}

export function clearModStorage(modId: string): void {
  try {
    localStorage.removeItem(STORAGE_PREFIX + modId);
  } catch {
    // Storage can be unavailable; nothing was kept then.
  }
}
