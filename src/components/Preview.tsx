// Browser preview for dev servers and docs. Finds localhost URLs your recent
// runs printed. Sites that refuse to be embedded open in your own browser instead.
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Session } from "../api";
import { Icon } from "./Icon";
import { spring } from "./ui";

const SIZES = [
  { id: "desktop", label: "Desktop", w: "100%" },
  { id: "tablet", label: "Tablet", w: "820px" },
  { id: "phone", label: "Phone", w: "390px" },
];

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?[^\s'"`)<>\]]*/g;

function normalize(u: string) {
  const t = u.trim();
  if (!t) return "";
  if (/^https?:\/\//.test(t)) return t.replace("0.0.0.0", "localhost");
  if (/^(localhost|127\.|\d+$)/.test(t)) return `http://${/^\d+$/.test(t) ? `localhost:${t}` : t}`;
  return `https://${t}`;
}

export function Preview({ initial, sessions }: { initial: string | null; sessions: Session[] }) {
  const [url, setUrl] = useState("");
  const [draft, setDraft] = useState("");
  const [size, setSize] = useState("desktop");
  const [nonce, setNonce] = useState(0);
  const [found, setFound] = useState<string[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    (async () => {
      const saved = initial ?? (await api.uiGet("browser_url").catch(() => null)) ?? "";
      setUrl(saved);
      setDraft(saved);
    })();
  }, [initial]);

  useEffect(() => {
    (async () => {
      const urls = new Set<string>();
      for (const s of sessions.slice(0, 6)) {
        const ev = await api.events(s.id).catch(() => []);
        for (const e of ev) {
          const p: any = e.payload;
          const text = p.kind === "tool_result" ? p.content : p.kind === "text" ? p.text : "";
          for (const m of String(text).matchAll(URL_RE)) urls.add(m[0].replace(/[.,;:]+$/, "").replace("0.0.0.0", "localhost"));
        }
      }
      setFound([...urls].slice(0, 8));
    })();
  }, [sessions.length]);

  const go = (u: string) => {
    const n = normalize(u);
    setUrl(n);
    setDraft(n);
    setNonce((x) => x + 1);
    api.uiSet("browser_url", n).catch(() => {});
  };

  return (
    <div className="preview">
      <div className="ws-bar">
        <button className="icon-btn" title="Back" onClick={() => { try { frame.current?.contentWindow?.history.back(); } catch {} }}><Icon name="back" size={15} /></button>
        <button className="icon-btn" title="Reload" onClick={() => setNonce((x) => x + 1)}><Icon name="refresh" size={14} /></button>
        <form className="url" onSubmit={(e) => { e.preventDefault(); go(draft); }}>
          <Icon name="globe" size={13} style={{ color: "var(--mute)" }} />
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="localhost:5173, or any URL" spellCheck={false} />
          {url && <button type="button" className="btn ghost sm" onClick={() => openUrl(url)} title="Open in your browser"><Icon name="external" size={13} /></button>}
        </form>
        <div className="seg">
          {SIZES.map((s) => (
            <button key={s.id} className={size === s.id ? "on" : ""} onClick={() => setSize(s.id)}>
              {size === s.id && <motion.span layoutId="size-pill" className="seg-pill" transition={spring} />}
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>
      {found.length > 0 && (
        <div className="found">
          <span className="mute" style={{ fontSize: 12, alignSelf: "center" }}>From your runs:</span>
          {found.map((u) => (
            <button key={u} className={`tag-btn ${u === url ? "on" : ""}`} onClick={() => go(u)}>{u.replace(/^https?:\/\//, "")}</button>
          ))}
        </div>
      )}
      <div className="frame-wrap">
        {url ? (
          <iframe
            ref={frame}
            key={`${url}-${nonce}`}
            src={url}
            style={{ width: SIZES.find((s) => s.id === size)!.w }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
          />
        ) : (
          <div className="empty" style={{ margin: "auto" }}>
            <h3>Preview a dev server or a page</h3>
            Type a port like <span className="mono">5173</span> or a URL. Sites that block embedding open in your own browser.
          </div>
        )}
      </div>
    </div>
  );
}
