// Results a run produced: images, video, audio, web pages, documents and 3D files,
// found in tool results (inline images, URLs in JSON, files written) and shown
// with the parameters that made them.
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, fmt, type Media } from "../api";
import { Icon } from "./Icon";
import { copy, fileSrc, isUrl, pathItems, urlItems, useMenu, useRun } from "./ctx";

export type OutKind = "image" | "video" | "audio" | "html" | "pdf" | "model" | "doc";
export interface Output {
  key: string;
  kind: OutKind;
  target: string; // URL or local path
  src: string; // what the webview loads
  name: string;
  params?: Record<string, unknown>;
  tool?: string;
}

const EXT: Record<string, OutKind> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", avif: "image", svg: "image", bmp: "image", heic: "image",
  mp4: "video", mov: "video", webm: "video", m4v: "video", mkv: "video",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio", aac: "audio",
  html: "html", htm: "html",
  pdf: "pdf",
  glb: "model", gltf: "model", obj: "model", fbx: "model", usdz: "model", blend: "model",
  docx: "doc", pptx: "doc", xlsx: "doc", csv: "doc", zip: "doc",
};
const extOf = (s: string) => (s.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? "").toLowerCase();
export const kindOf = (s: string): OutKind | null => EXT[extOf(s)] ?? null;

const URL_G = /https?:\/\/[^\s"'<>`)\]\\]+/g;
const PATH_G = /(?:~|\/(?:Users|home|tmp|var|private|Volumes|opt))\/[^\s"'<>`):;\]\\]+/g;
const QUIET_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "ToolSearch", "WebSearch"]);
const GEN = /generat|create|render|upscale|edit_image|remove_background|reframe|outpaint|voice|tts|speech|image|video|audio|music|3d/i;

/** Scalar settings from a tool call, one level into `params`/`arguments`, for showing next to a result. */
export function paramsOf(input: any): Record<string, unknown> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, unknown> = {};
  const take = (o: any) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (v == null || v === "") continue;
      if (typeof v === "object" && !Array.isArray(v)) continue;
      if (Array.isArray(v) && (v.length > 6 || v.some((x) => typeof x === "object"))) continue;
      out[k] = v;
    }
  };
  take(input);
  for (const k of ["params", "arguments", "options", "settings", "config"]) if (input[k] && typeof input[k] === "object") take(input[k]);
  delete out.context;
  return out;
}

export interface StepLike { id: string; name: string; input: any; result?: { content: string; is_error: boolean; media?: Media[]; meta?: any } }

/** Find every output in a list of tool steps. `lastGen` carries the latest generation call across groups. */
export function outputsOf(steps: StepLike[], lastGen: { current: StepLike | null }): Output[] {
  const outs = new Map<string, Output>();
  const alias = new Map<string, string>(); // local path -> the URL it was downloaded from
  const add = (o: Output) => {
    const k = alias.get(o.key) ?? o.key;
    if (!outs.has(k)) outs.set(k, { ...o, key: k });
  };
  for (const st of steps) {
    const isMcp = st.name.startsWith("mcp__");
    const short = st.name.replace(/^mcp__.+?__/, "");
    if (isMcp && GEN.test(short) && !/wait|status|list|get|show|display|search|explore|estimate|balance/i.test(short)) lastGen.current = st;
    const params = isMcp ? paramsOf(lastGen.current?.input) : undefined;
    const genTool = lastGen.current?.name.replace(/^mcp__.+?__/, "");
    const r = st.result;
    if (r?.is_error) continue;

    // Downloads: `curl URL -o PATH` makes PATH the same output as URL.
    if (st.name === "Bash" && typeof st.input?.command === "string") {
      const cmd: string = st.input.command;
      const urls = [...cmd.matchAll(URL_G)].map((m) => m[0]);
      const paths = [...cmd.matchAll(PATH_G)].map((m) => m[0]);
      if (urls.length === 1) for (const p of paths) alias.set(p, urls[0]);
    }

    // Inline images (Read of an image, MCP image blocks), saved to disk by the app.
    for (const m of r?.media ?? []) {
      const local = st.name === "Read" ? String(st.input?.file_path ?? "") : "";
      const target = m.path ?? local;
      const src = m.path ? fileSrc(m.path) : m.data ? `data:${m.mime ?? "image/png"};base64,${m.data}` : "";
      if (!src) continue;
      add({ key: local || target || src.slice(0, 80), kind: "image", target: local || target, src, name: fmt.base(local || target || "image"), params, tool: genTool });
    }

    // Files the agent wrote that are worth opening.
    if ((st.name === "Write" || st.name === "NotebookEdit") && st.input?.file_path) {
      const p = String(st.input.file_path);
      const k = kindOf(p);
      if (k) add({ key: p, kind: k, target: p, src: fileSrc(p), name: fmt.base(p) });
    }
    if (QUIET_TOOLS.has(st.name) || !r) continue;

    // URLs and paths in the result (MCP JSON, shell output).
    const text = r.content + (typeof r.meta?.stdout === "string" ? `\n${r.meta.stdout}` : "");
    let json: any = null;
    if (isMcp) try { json = JSON.parse(r.content); } catch {}
    if (json) {
      walk(json, null, (url, kindHint) => {
        const k = kindOf(url) ?? kindHint;
        if (k) add({ key: url, kind: k, target: url, src: url, name: fmt.base(url.split("?")[0]), params, tool: genTool });
      });
    } else {
      for (const m of text.matchAll(URL_G)) {
        const url = m[0].replace(/[.,;]+$/, "");
        const k = kindOf(url);
        if (k && k !== "html") add({ key: url, kind: k, target: url, src: url, name: fmt.base(url.split("?")[0]), params, tool: genTool });
      }
    }
    if (st.name === "Bash" || isMcp) {
      for (const m of (text + "\n" + (st.input?.command ?? "")).matchAll(PATH_G)) {
        const p = m[0].replace(/[.,]+$/, "");
        const k = kindOf(p);
        if (k && k !== "doc") add({ key: p, kind: k, target: p, src: fileSrc(p), name: fmt.base(p), params, tool: genTool });
      }
    }
  }
  return [...outs.values()].slice(0, 24);
}

function walk(v: any, parent: any, hit: (url: string, kind: OutKind | null) => void, key = "") {
  if (typeof v === "string") {
    if (!isUrl(v) || /thumb|avatar|icon|logo/i.test(key)) return;
    const t = String(parent?.type ?? parent?.media_type ?? parent?.kind ?? "").toLowerCase();
    const hint: OutKind | null = /image|video|audio/.test(key)
      ? (key.match(/image|video|audio/)![0] as OutKind)
      : t.includes("image") ? "image" : t.includes("video") ? "video" : t.includes("audio") || t.includes("sound") || t.includes("music") || t.includes("voice") ? "audio"
      : null;
    if (/^(result_?url|url|output_?url|download_?url|file_?url|media_?url|src|uri|image|video|audio|[a-z_]*_url)$/i.test(key) || kindOf(v)) hit(v, hint);
    return;
  }
  if (Array.isArray(v)) return v.forEach((x) => walk(x, parent, hit, key));
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, v, hit, k);
}

// ---------- UI ----------

const PRIORITY = ["model", "aspect_ratio", "resolution", "size", "duration", "quality", "style", "seed", "num_images", "count", "voice", "fps", "format", "output_format"];

export function ParamChips({ params, max = 6 }: { params?: Record<string, unknown>; max?: number }) {
  if (!params) return null;
  const keys = Object.keys(params).filter((k) => k !== "prompt" && k !== "negative_prompt" && String(params[k]).length < 60);
  keys.sort((a, b) => (PRIORITY.indexOf(a) + 1 || 99) - (PRIORITY.indexOf(b) + 1 || 99));
  return (
    <div className="pchips">
      {keys.slice(0, max).map((k) => (
        <span key={k} className="pchip" title={`${k}: ${String(params[k])}`}>
          <i>{k.replace(/_/g, " ")}</i>
          {Array.isArray(params[k]) ? (params[k] as unknown[]).join(", ") : String(params[k])}
        </span>
      ))}
    </div>
  );
}

function OutIcon({ kind }: { kind: OutKind }) {
  const n = { image: "image", video: "video", audio: "music", html: "globe", pdf: "file", model: "box", doc: "file" }[kind];
  return <Icon name={n} size={16} />;
}

export function Gallery({ items }: { items: Output[] }) {
  const [view, setView] = useState<number | null>(null);
  if (!items.length) return null;
  const visual = items.filter((o) => o.kind === "image" || o.kind === "video");
  const other = items.filter((o) => o.kind !== "image" && o.kind !== "video");
  return (
    <div className="gallery">
      {visual.length > 0 && (
        <div className={`g-grid n${Math.min(visual.length, 3)}`}>
          {visual.map((o) => (
            <OutCard key={o.key} o={o} onView={() => setView(items.indexOf(o))} />
          ))}
        </div>
      )}
      {other.map((o) => <OutRow key={o.key} o={o} />)}
      <AnimatePresence>{view != null && <Lightbox items={items} at={view} onClose={() => setView(null)} onMove={setView} />}</AnimatePresence>
    </div>
  );
}

function useActions(o: Output) {
  const run = useRun();
  const { open, toast } = useMenu();
  const remote = isUrl(o.target);
  const save = () =>
    api.saveUrl(o.target, remote ? undefined : fmt.base(o.target)).then(
      (p) => toast(`Saved to Downloads/VZN/${fmt.base(p)}`, { label: "Show", run: () => revealItemInDir(p) }),
      (e) => toast(String(e)),
    );
  const openIt = () => (remote ? (o.kind === "html" && run ? run.openUrl(o.target) : openUrl(o.target)) : o.kind === "html" && run ? run.openUrl(o.src) : openPath(o.target));
  const reveal = () => (remote ? save() : revealItemInDir(o.target));
  const menu = (e: React.MouseEvent) =>
    open(e, remote ? urlItems(o.target, run, toast) : [...pathItems(o.target, run, toast), { label: "Save a copy to Downloads", icon: "download", run: save }]);
  return { remote, save, openIt, reveal, menu, copyIt: () => copy(o.target).then(() => toast(remote ? "Link copied" : "Path copied")) };
}

function OutCard({ o, onView }: { o: Output; onView: () => void }) {
  const a = useActions(o);
  const [broken, setBroken] = useState(false);
  return (
    <motion.div className="g-card" layout initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} onContextMenu={a.menu}>
      <div className="g-media" onClick={onView}>
        {broken ? (
          <div className="g-broken"><OutIcon kind={o.kind} /><span>Can't load preview</span></div>
        ) : o.kind === "image" ? (
          <img src={o.src} alt={o.name} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <video src={o.src} muted loop playsInline preload="metadata" onMouseEnter={(e) => e.currentTarget.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.pause()} onError={() => setBroken(true)} />
        )}
        <span className="g-kind"><OutIcon kind={o.kind} /></span>
      </div>
      <div className="g-foot">
        <div className="g-meta">
          {o.params?.prompt ? <div className="g-prompt" title={String(o.params.prompt)}>{String(o.params.prompt)}</div> : <div className="g-prompt">{o.name}</div>}
          <ParamChips params={o.params} max={3} />
        </div>
        <div className="g-acts">
          <button className="icon-btn sm" title="Save to Downloads/VZN" onClick={a.save}><Icon name="download" size={13} /></button>
          <button className="icon-btn sm" title={a.remote ? "Copy link" : "Show in Finder"} onClick={a.remote ? a.copyIt : a.reveal}><Icon name={a.remote ? "copy" : "folder"} size={13} /></button>
          <button className="icon-btn sm" title="More" onClick={a.menu}><Icon name="dots" size={13} /></button>
        </div>
      </div>
    </motion.div>
  );
}

function OutRow({ o }: { o: Output }) {
  const a = useActions(o);
  return (
    <div className={`g-row ${o.kind}`} onContextMenu={a.menu}>
      <span className="g-ic"><OutIcon kind={o.kind} /></span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="g-name">{o.name}</div>
        {o.kind === "audio" ? <audio src={o.src} controls preload="metadata" /> : <div className="mute g-sub">{a.remote ? o.target.replace(/^https?:\/\//, "").slice(0, 70) : fmt.short(o.target)}</div>}
        <ParamChips params={o.params} max={4} />
      </div>
      <div className="g-acts">
        <button className="btn sm" onClick={a.openIt}>{o.kind === "html" ? <><Icon name="globe" size={13} /> Preview</> : <><Icon name="external" size={13} /> Open</>}</button>
        <button className="icon-btn sm" title="More" onClick={a.menu}><Icon name="dots" size={13} /></button>
      </div>
    </div>
  );
}

function Lightbox({ items, at, onClose, onMove }: { items: Output[]; at: number; onClose: () => void; onMove: (i: number) => void }) {
  const o = items[at];
  const a = useActions(o);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onMove((at + 1) % items.length);
      if (e.key === "ArrowLeft") onMove((at - 1 + items.length) % items.length);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [at, items.length]);
  return (
    <motion.div className="lightbox" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div className="lb-body" initial={{ scale: 0.96, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.97 }} onClick={(e) => e.stopPropagation()} onContextMenu={a.menu}>
        <div className="lb-media">
          {o.kind === "image" && <img src={o.src} alt={o.name} />}
          {o.kind === "video" && <video src={o.src} controls autoPlay loop />}
          {o.kind === "audio" && <audio src={o.src} controls autoPlay />}
        </div>
        <div className="lb-side">
          <div className="lb-h"><b>{o.tool ? o.tool.replace(/_/g, " ") : o.name}</b><button className="icon-btn" onClick={onClose}><Icon name="x" size={14} /></button></div>
          {o.params?.prompt ? <div className="lb-prompt">{String(o.params.prompt)}</div> : null}
          {o.params?.negative_prompt ? <div className="lb-prompt mute">Avoid: {String(o.params.negative_prompt)}</div> : null}
          <ParamChips params={o.params} max={20} />
          <div className="mute lb-src">{a.remote ? o.target : fmt.short(o.target)}</div>
          <div className="lb-acts">
            <button className="btn sm primary" onClick={a.save}><Icon name="download" size={13} /> Save</button>
            <button className="btn sm" onClick={a.openIt}><Icon name="external" size={13} /> Open</button>
            <button className="btn sm" onClick={a.copyIt}><Icon name="copy" size={13} /> {a.remote ? "Copy link" : "Copy path"}</button>
            {o.params?.prompt ? <button className="btn sm ghost" onClick={() => copy(String(o.params!.prompt))}>Copy prompt</button> : null}
          </div>
          {items.length > 1 && <div className="mute" style={{ marginTop: "auto", fontSize: 12 }}>{at + 1} of {items.length} · ← →</div>}
        </div>
      </motion.div>
    </motion.div>
  );
}
