import type { VznArtifactType } from "@t3tools/contracts";
import { ARTIFACT_PIN_SCRIPT } from "@t3tools/shared/artifactPin";

/**
 * HTML, SVG and React artifacts run in an iframe with `sandbox="allow-scripts"` and no same-origin
 * access, so they cannot reach VZN's page, storage or RPC. The CSP allows scripts and styles only
 * from the public CDNs below; the page reaches VZN only through the postMessage bridge.
 */
const CDNS = [
  "https://cdnjs.cloudflare.com",
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdn.tailwindcss.com",
];
const CDN_LIST = CDNS.join(" ");

// 'unsafe-eval' is for React artifacts, which Babel compiles in the page.
export const ARTIFACT_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${CDN_LIST}`,
  `style-src 'unsafe-inline' ${CDN_LIST} https://fonts.googleapis.com`,
  `font-src data: ${CDN_LIST} https://fonts.gstatic.com`,
  `img-src data: blob: ${CDN_LIST}`,
  "media-src data: blob:",
  `connect-src ${CDN_LIST}`,
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * The iframe's sandbox. No `allow-popups` or `allow-forms`: a page cannot open the user's browser
 * or post a form to another site. The desktop app also stops the frame navigating itself away.
 */
export const ARTIFACT_SANDBOX = "allow-scripts allow-modals allow-downloads";

/** The http(s) address an artifact asked to open, or null when it may not be opened. */
export function artifactExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** After the user cancels a link, the page may not ask again for this long. */
const ARTIFACT_LINK_COOLDOWN_MS = 5_000;

/** Remembers when the user last cancelled each artifact's link request. */
export function makeArtifactLinkCooldown(
  cooldownMs: number = ARTIFACT_LINK_COOLDOWN_MS,
  now: () => number = Date.now,
) {
  const cancelledAt = new Map<string, number>();
  return {
    coolingDown: (artifactKey: string): boolean => {
      const at = cancelledAt.get(artifactKey);
      if (at === undefined) return false;
      if (now() - at < cooldownMs) return true;
      cancelledAt.delete(artifactKey);
      return false;
    },
    cancelled: (artifactKey: string): void => {
      cancelledAt.set(artifactKey, now());
    },
  };
}

/** How much of the user's Claude plan one artifact page may spend through `window.claude`. */
export const ARTIFACT_COMPLETE_LIMITS = {
  maxConcurrent: 2,
  maxPerMinute: 10,
  maxPromptChars: 32_000,
} as const;

export type ArtifactCompleteRefusal = "too-long" | "busy" | "rate";

/**
 * Counts each artifact's `window.claude.complete` calls so a page cannot loop it and burn the
 * user's plan. `begin` returns why when a call must be refused, or a function that
 * ends the call once it settles.
 */
export function makeArtifactCompleteLimiter(
  limits: {
    readonly maxConcurrent: number;
    readonly maxPerMinute: number;
    readonly maxPromptChars: number;
  } = ARTIFACT_COMPLETE_LIMITS,
  now: () => number = Date.now,
) {
  const running = new Map<string, number>();
  const started = new Map<string, Array<number>>();
  return {
    begin(
      artifactKey: string,
      prompt: string,
    ):
      | { readonly ok: true; readonly end: () => void }
      | { readonly ok: false; readonly reason: ArtifactCompleteRefusal } {
      if (prompt.length > limits.maxPromptChars) return { ok: false, reason: "too-long" };
      if ((running.get(artifactKey) ?? 0) >= limits.maxConcurrent) {
        return { ok: false, reason: "busy" };
      }
      const at = now();
      const recent = (started.get(artifactKey) ?? []).filter((time) => at - time < 60_000);
      if (recent.length >= limits.maxPerMinute) {
        started.set(artifactKey, recent);
        return { ok: false, reason: "rate" };
      }
      started.set(artifactKey, [...recent, at]);
      running.set(artifactKey, (running.get(artifactKey) ?? 0) + 1);
      let ended = false;
      return {
        ok: true,
        end: () => {
          if (ended) return;
          ended = true;
          const left = (running.get(artifactKey) ?? 1) - 1;
          if (left <= 0) running.delete(artifactKey);
          else running.set(artifactKey, left);
        },
      };
    },
  };
}

const ARTIFACT_METHODS = [
  "complete",
  "storage.get",
  "storage.set",
  "storage.delete",
  "storage.list",
  "openExternal",
] as const;
export type ArtifactMethod = (typeof ARTIFACT_METHODS)[number];

/** `window.claude` and `window.storage`, with the same shapes Claude's artifacts use. */
const BRIDGE = `(() => {
  let next = 0;
  const pending = new Map();
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    parent.postMessage({ vznArtifact: 1, id, method, params }, "*");
  });
  addEventListener("message", (event) => {
    const data = event.data;
    if (event.source !== parent || !data || data.vznArtifact !== 1 || !pending.has(data.id)) return;
    const waiter = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) waiter.reject(new Error(data.error)); else waiter.resolve(data.result);
  });
  const report = (message) => parent.postMessage({ vznArtifact: 1, kind: "error", message: String(message).slice(0, 4000) }, "*");
  addEventListener("error", (event) => report(event.error && event.error.stack ? event.error.stack : event.message));
  addEventListener("unhandledrejection", (event) => report(event.reason && event.reason.stack ? event.reason.stack : event.reason));
  window.__vznReport = report;
  const openExternal = (url) => call("openExternal", { url: String(url) });
  window.claude = Object.freeze({
    complete: (prompt) => call("complete", { prompt: String(prompt) }),
    openExternal,
  });
  // The frame has no popups and cannot navigate away, so web links go to VZN, which asks first.
  // Only absolute addresses: a srcdoc page's base is VZN's own URL, so "#top" must stay in the page.
  const absolute = (url) => { try { return new URL(String(url)).href; } catch { return null; } };
  window.open = (url) => { const href = absolute(url); if (href) openExternal(href).catch(() => {}); return null; };
  addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button > 1) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link || link.hasAttribute("download")) return;
    const href = absolute(link.getAttribute("href"));
    if (!href || !/^https?:/i.test(href)) return;
    event.preventDefault();
    openExternal(href).catch(() => {});
  });
  window.storage = Object.freeze({
    get: (key) => call("storage.get", { key: String(key) }),
    set: (key, value) => call("storage.set", { key: String(key), value: String(value) }),
    delete: (key) => call("storage.delete", { key: String(key) }),
    list: (prefix) => call("storage.list", { prefix: prefix == null ? "" : String(prefix) }),
  });
})();`;

function head(extra = ""): string {
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><script>${BRIDGE}${ARTIFACT_PIN_SCRIPT}</script>${extra}`;
}

// Any CSP, refresh or base the page declares, in its head or body, is dropped so it cannot loosen
// the sandbox or send the page elsewhere.
function dropPageMetas(doc: Document): void {
  for (const element of doc.querySelectorAll("meta[http-equiv], base")) element.remove();
}

function htmlDocument(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropPageMetas(doc);
  const holder = doc.createElement("template");
  holder.innerHTML = head();
  doc.head.prepend(...Array.from(holder.content.childNodes));
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function svgDocument(svg: string): string {
  const doc = new DOMParser().parseFromString(
    `<!doctype html><html><head></head><body>${svg}</body></html>`,
    "text/html",
  );
  dropPageMetas(doc);
  const holder = doc.createElement("template");
  holder.innerHTML = head(
    "<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style>",
  );
  doc.head.prepend(...Array.from(holder.content.childNodes));
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/** Libraries a React artifact can import, as UMD builds and the global each one sets. */
const REACT_LIBRARIES: Readonly<
  Record<string, { readonly global: string; readonly urls: ReadonlyArray<string> }>
> = {
  react: { global: "React", urls: [] },
  "react-dom": { global: "ReactDOM", urls: [] },
  "react-dom/client": { global: "ReactDOM", urls: [] },
  "lucide-react": {
    global: "LucideReact",
    urls: ["https://unpkg.com/lucide-react@0.383.0/dist/umd/lucide-react.js"],
  },
  recharts: {
    global: "Recharts",
    urls: [
      "https://cdnjs.cloudflare.com/ajax/libs/prop-types/15.8.1/prop-types.min.js",
      "https://unpkg.com/recharts@2.12.7/umd/Recharts.js",
    ],
  },
  lodash: {
    global: "_",
    urls: ["https://cdnjs.cloudflare.com/ajax/libs/lodash.js/4.17.21/lodash.min.js"],
  },
  d3: { global: "d3", urls: ["https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"] },
  three: {
    global: "THREE",
    urls: ["https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"],
  },
  papaparse: {
    global: "Papa",
    urls: ["https://cdnjs.cloudflare.com/ajax/libs/PapaParse/5.4.1/papaparse.min.js"],
  },
  mathjs: {
    global: "math",
    urls: ["https://cdnjs.cloudflare.com/ajax/libs/mathjs/12.4.2/math.min.js"],
  },
  "chart.js": {
    global: "Chart",
    urls: ["https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"],
  },
};

/** The modules a component imports, in source order. */
export function reactImports(source: string): ReadonlyArray<string> {
  const found = new Set<string>();
  for (const match of source.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]/g)) {
    found.add(match[1]!);
  }
  for (const match of source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g))
    found.add(match[1]!);
  return [...found];
}

function reactDocument(source: string): string {
  const imports = reactImports(source);
  const unknown = imports.filter((name) => !(name in REACT_LIBRARIES) && !name.endsWith(".css"));
  const scripts = [...new Set(imports.flatMap((name) => REACT_LIBRARIES[name]?.urls ?? []))];
  const globals = Object.fromEntries(
    imports.flatMap((name) => {
      const library = REACT_LIBRARIES[name];
      return library ? [[name, library.global]] : [];
    }),
  );
  const run = `(() => {
  const unknown = ${JSON.stringify(unknown)};
  if (unknown.length > 0) { window.__vznReport("This artifact imports " + unknown.join(", ") + ", which artifacts can't load. Use React, lucide-react, recharts, lodash, d3, three, papaparse, mathjs or chart.js."); return; }
  const globals = ${JSON.stringify(globals)};
  try {
    const compiled = Babel.transform(${JSON.stringify(source).replace(/</g, "\\u003c")}, {
      filename: "artifact.tsx",
      presets: ["react", ["typescript", { isTSX: true, allExtensions: true }]],
      plugins: ["transform-modules-commonjs"],
    }).code;
    const module = { exports: {} };
    const require = (name) => {
      if (name.endsWith(".css")) return {};
      const key = globals[name];
      if (!key) throw new Error("Can't load " + name + " in an artifact.");
      const value = window[key];
      return value && value.__esModule ? value : Object.assign({ default: value }, value);
    };
    new Function("require", "module", "exports", "React", compiled)(require, module, module.exports, React);
    const Component = module.exports.default || Object.values(module.exports).find((value) => typeof value === "function");
    if (!Component) throw new Error("A React artifact needs a default export: the component to show.");
    ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(Component));
  } catch (error) { window.__vznReport(error && error.stack ? error.stack : error); }
})();`;
  // crossorigin lets a library's error reach the page with its message, not as "Script error".
  const tag = (src: string) => `<script crossorigin="anonymous" src="${src}"></script>`;
  const tags = [
    tag("https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"),
    tag("https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"),
    // Some UMD builds, such as lucide-react's, look React up by its package name.
    `<script>window.react = window.React; window["react-dom"] = window.ReactDOM;</script>`,
    tag("https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.26.4/babel.min.js"),
    tag("https://cdn.tailwindcss.com/3.4.16"),
    ...scripts.map(tag),
  ].join("");
  return `<!doctype html><html><head>${head(tags)}</head><body><div id="root"></div><script>${run}</script></body></html>`;
}

/** The sandboxed page an artifact renders as, or null when VZN draws the type itself. */
export function buildArtifactDocument(type: VznArtifactType, content: string): string | null {
  switch (type) {
    case "html":
      return htmlDocument(content);
    case "svg":
      return svgDocument(content);
    case "react":
      return reactDocument(content);
    default:
      return null;
  }
}

export interface ArtifactRequest {
  readonly id: number;
  readonly method: ArtifactMethod;
  readonly params: Record<string, unknown>;
}

export type ArtifactMessage =
  | { readonly kind: "request"; readonly request: ArtifactRequest }
  | { readonly kind: "error"; readonly message: string };

export function parseArtifactMessage(data: unknown): ArtifactMessage | null {
  if (data === null || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.vznArtifact !== 1) return null;
  if (record.kind === "error") {
    return { kind: "error", message: typeof record.message === "string" ? record.message : "" };
  }
  if (typeof record.id !== "number") return null;
  const method = ARTIFACT_METHODS.find((candidate) => candidate === record.method);
  if (method === undefined) return null;
  const params =
    record.params !== null && typeof record.params === "object" && !Array.isArray(record.params)
      ? (record.params as Record<string, unknown>)
      : {};
  return { kind: "request", request: { id: record.id, method, params } };
}

const STORAGE_PREFIX = "vzn:artifact-storage:";
// Claude's artifacts get 20 MB on a server; a browser's local storage is far smaller, so cap it.
const MAX_STORAGE_BYTES = 1024 * 1024;

function readStorage(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Answers `window.storage` for one artifact, kept in this browser. */
export function answerArtifactStorage(
  artifactKey: string,
  method: Exclude<ArtifactMethod, "complete">,
  params: Record<string, unknown>,
): unknown {
  const store = readStorage(artifactKey);
  const key = String(params.key ?? "");
  switch (method) {
    case "storage.get":
      return key in store ? { key, value: store[key] } : null;
    case "storage.list": {
      const prefix = String(params.prefix ?? "");
      return { keys: Object.keys(store).filter((name) => name.startsWith(prefix)) };
    }
    case "storage.set":
    case "storage.delete": {
      const next = { ...store };
      if (method === "storage.set") next[key] = String(params.value ?? "");
      else delete next[key];
      const serialized = JSON.stringify(next);
      if (serialized.length > MAX_STORAGE_BYTES) {
        throw new Error("This artifact's storage is full (1 MB).");
      }
      localStorage.setItem(STORAGE_PREFIX + artifactKey, serialized);
      return method === "storage.set" ? { key, value: next[key] } : { key, deleted: true };
    }
  }
}

const CLAUDE_ALLOWED = "vzn:artifact-claude-allowed";

export function artifactMayCallClaude(artifactKey: string): boolean {
  try {
    const raw = localStorage.getItem(CLAUDE_ALLOWED);
    const allowed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(allowed) && allowed.includes(artifactKey);
  } catch {
    return false;
  }
}

export function allowArtifactToCallClaude(artifactKey: string): void {
  try {
    const raw = localStorage.getItem(CLAUDE_ALLOWED);
    const allowed: unknown = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(allowed) ? allowed.filter((entry) => typeof entry === "string") : [];
    localStorage.setItem(CLAUDE_ALLOWED, JSON.stringify([...new Set([...list, artifactKey])]));
  } catch {
    // Without storage the page asks again next time.
  }
}

/** The file name a download gets. */
export function artifactFileName(
  title: string,
  type: VznArtifactType,
  language: string | undefined,
): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "artifact";
  const extension =
    type === "code"
      ? codeExtension(language)
      : { html: "html", markdown: "md", svg: "svg", mermaid: "mmd", react: "jsx" }[type];
  return `${base}.${extension}`;
}

const CODE_EXTENSIONS: Readonly<Record<string, string>> = {
  javascript: "js",
  typescript: "ts",
  python: "py",
  ruby: "rb",
  rust: "rs",
  golang: "go",
  go: "go",
  shell: "sh",
  bash: "sh",
  markdown: "md",
  kotlin: "kt",
  csharp: "cs",
  "c#": "cs",
  "c++": "cpp",
  cpp: "cpp",
  yaml: "yml",
};

function codeExtension(language: string | undefined): string {
  const name = (language ?? "").toLowerCase().trim();
  if (name === "") return "txt";
  return CODE_EXTENSIONS[name] ?? (/^[a-z0-9]{1,6}$/.test(name) ? name : "txt");
}
