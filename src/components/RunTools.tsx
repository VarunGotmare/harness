// The run's own workspace, shown in its sidebar: the files it touched, a browser
// where its links open, and a terminal in its folder. Each run keeps its own.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js/lib/common";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, fmt, on, type DirEntry, type FileBody, type FileStat } from "../api";
import { Icon } from "./Icon";
import { LANG, escapeHtml, splitLines } from "./Files";
import { Md } from "./chat";
import { fileSrc, pathItems, useMenu, useRun } from "./ctx";
import { kindOf } from "./outputs";

const rel = (p: string, cwd: string) => (p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : fmt.short(p));

// ---------- files ----------

export function RunFiles({ sessionId, cwd, open, onOpen }: { sessionId: string; cwd: string; open: string | null; onOpen: (p: string | null) => void }) {
  const [stats, setStats] = useState<FileStat[]>([]);
  const [mode, setMode] = useState<"touched" | "all">("touched");
  const { open: menu, toast } = useMenu();
  const run = useRun();
  useEffect(() => {
    api.fileStats(sessionId).then(setStats).catch(() => {});
    const sub = on.touch((t) => t.session_id === sessionId && api.fileStats(sessionId).then(setStats));
    return () => { sub.then((u) => u()); };
  }, [sessionId]);
  const groups = useMemo(() => {
    const made = stats.filter((s) => s.writes > 0 && !s.edits);
    const edited = stats.filter((s) => s.edits > 0);
    const read = stats.filter((s) => !s.writes && !s.edits);
    return [["Created", made, "amber"], ["Edited", edited, "green"], ["Read", read, "blue"]] as const;
  }, [stats]);

  if (open) return <FileViewer path={open} cwd={cwd} onBack={() => onOpen(null)} />;
  return (
    <div className="rp-files">
      <div className="rp-bar">
        <div className="seg">
          <button className={mode === "touched" ? "on" : ""} onClick={() => setMode("touched")}>This run</button>
          <button className={mode === "all" ? "on" : ""} onClick={() => setMode("all")}>Folder</button>
        </div>
        <button className="icon-btn sm" title="Show folder in Finder" style={{ marginLeft: "auto" }} onClick={() => revealItemInDir(cwd)}><Icon name="folder" size={13} /></button>
      </div>
      <div className="rp-scroll">
        {mode === "touched" ? (
          <>
            {groups.map(([label, list, color]) =>
              list.length ? (
                <div key={label} className="rp-group">
                  <div className="menu-label">{label} · {list.length}</div>
                  {list.map((f) => (
                    <div key={f.path} className="rp-file" onClick={() => onOpen(f.path)} onContextMenu={(e) => menu(e, pathItems(f.path, run, toast))} title={f.path}>
                      <span className={`fdot ${color}`} />
                      <span className="fn">{fmt.base(f.path)}</span>
                      <span className="fp mute">{rel(f.path, cwd).split("/").slice(0, -1).join("/")}</span>
                    </div>
                  ))}
                </div>
              ) : null,
            )}
            {!stats.length && <div className="empty">No files touched yet.</div>}
          </>
        ) : (
          <Tree dir={cwd} depth={0} onOpen={onOpen} touched={new Map(stats.map((s) => [s.path, s]))} />
        )}
      </div>
    </div>
  );
}

function Tree({ dir, depth, onOpen, touched }: { dir: string; depth: number; onOpen: (p: string) => void; touched: Map<string, FileStat> }) {
  const [list, setList] = useState<DirEntry[] | null>(null);
  const [openDirs, setOpenDirs] = useState<Set<string>>(new Set());
  const { open: menu, toast } = useMenu();
  const run = useRun();
  useEffect(() => { api.listDir(dir).then(setList).catch(() => setList([])); }, [dir]);
  if (!list) return <div className="mute" style={{ paddingLeft: 12 + depth * 14 }}>…</div>;
  return (
    <>
      {list.map((e) => {
        const t = touched.get(e.path);
        return (
          <div key={e.path}>
            <div
              className="rp-file tree"
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => (e.dir ? setOpenDirs((s) => { const n = new Set(s); n.has(e.path) ? n.delete(e.path) : n.add(e.path); return n; }) : onOpen(e.path))}
              onContextMenu={(ev) => menu(ev, pathItems(e.path, run, toast))}
            >
              <Icon name={e.dir ? "folder" : "file"} size={12} style={{ opacity: 0.6 }} />
              <span className="fn" style={{ fontWeight: 400 }}>{e.name}</span>
              {t && <span className={`fdot ${t.edits ? "green" : t.writes ? "amber" : "blue"}`} style={{ marginLeft: "auto" }} />}
            </div>
            {e.dir && openDirs.has(e.path) && <Tree dir={e.path} depth={depth + 1} onOpen={onOpen} touched={touched} />}
          </div>
        );
      })}
    </>
  );
}

function FileViewer({ path, cwd, onBack }: { path: string; cwd: string; onBack: () => void }) {
  const [body, setBody] = useState<FileBody | null>(null);
  const [err, setErr] = useState("");
  const [raw, setRaw] = useState(false);
  const run = useRun();
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const kind = kindOf(path);
  useEffect(() => {
    setBody(null); setErr("");
    if (kind === "video" || kind === "audio" || kind === "pdf") return;
    api.readFile(path).then(setBody).catch((e) => setErr(String(e)));
  }, [path]);
  const html = useMemo(() => {
    if (body?.kind !== "text" || body.text.length > 400_000) return null;
    try {
      const lang = LANG[ext];
      return (lang && hljs.getLanguage(lang) ? hljs.highlight(body.text, { language: lang }) : hljs.highlightAuto(body.text.slice(0, 60000))).value;
    } catch { return null; }
  }, [body, ext]);
  return (
    <div className="rp-files">
      <div className="rp-bar">
        <button className="icon-btn sm" onClick={onBack} title="Back to files"><Icon name="back" size={14} /></button>
        <b className="rp-title" title={path}>{rel(path, cwd)}</b>
        <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
          {ext === "md" && <button className="btn sm ghost" onClick={() => setRaw(!raw)}>{raw ? "Preview" : "Source"}</button>}
          {kind === "html" && run && <button className="icon-btn sm" title="Preview in this run's browser" onClick={() => run.openUrl(fileSrc(path))}><Icon name="globe" size={13} /></button>}
          <button className="icon-btn sm" title="Show in Finder" onClick={() => revealItemInDir(path)}><Icon name="folder" size={13} /></button>
          <button className="icon-btn sm" title="Open with default app" onClick={() => openPath(path)}><Icon name="external" size={13} /></button>
        </div>
      </div>
      <motion.div className="rp-scroll sel" key={path} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        {err && <div className="err" style={{ padding: 14 }}>{err}</div>}
        {kind === "video" && <video src={fileSrc(path)} controls style={{ width: "100%" }} />}
        {kind === "audio" && <audio src={fileSrc(path)} controls style={{ width: "100%", margin: 14 }} />}
        {kind === "pdf" && <iframe src={fileSrc(path)} className="rp-pdf" />}
        {body?.kind === "image" && <div className="img-view"><img src={body.data} alt="" /></div>}
        {body?.kind === "binary" && <div className="empty"><h3>Binary file</h3>Open it in its own app.</div>}
        {body?.kind === "text" && ext === "md" && !raw && <div className="md-view msg-text"><Md>{body.text}</Md></div>}
        {body?.kind === "text" && (ext !== "md" || raw) && (
          <pre className="code-view">
            {splitLines(html ?? escapeHtml(body.text)).map((l, i) => <span key={i} className="ln" dangerouslySetInnerHTML={{ __html: l || " " }} />)}
          </pre>
        )}
      </motion.div>
    </div>
  );
}

// ---------- browser ----------

const lastUrl = new Map<string, string>();

export function RunBrowser({ sessionId, url, links, onUrl }: { sessionId: string; url: string | null; links: string[]; onUrl: (u: string) => void }) {
  const [draft, setDraft] = useState(url ?? "");
  const [nonce, setNonce] = useState(0);
  const [blocked, setBlocked] = useState<string | null>(null);
  const current = url ?? lastUrl.get(sessionId) ?? null;
  useEffect(() => {
    if (!current) return;
    lastUrl.set(sessionId, current);
    setDraft(current);
    setBlocked(null);
    if (/^https?:\/\/(asset\.localhost|localhost|127\.0\.0\.1)/.test(current) || current.startsWith("asset:")) return;
    let alive = true;
    api.frameOk(current).then((ok) => {
      if (alive && !ok) { setBlocked(current); openUrl(current); }
    }).catch(() => {});
    return () => { alive = false; };
  }, [current, sessionId]);
  const go = (u: string) => {
    let v = u.trim();
    if (!v) return;
    if (!/^[a-z]+:\/\//i.test(v)) v = /^(localhost|127\.)/.test(v) ? `http://${v}` : `https://${v}`;
    onUrl(v);
  };
  return (
    <div className="rp-files">
      <div className="rp-bar">
        <button className="icon-btn sm" title="Reload" onClick={() => setNonce((n) => n + 1)}><Icon name="refresh" size={13} /></button>
        <form style={{ flex: 1, minWidth: 0 }} onSubmit={(e) => { e.preventDefault(); go(draft); }}>
          <input className="input url-in" value={draft} placeholder="localhost:5173 or any link" onChange={(e) => setDraft(e.target.value)} />
        </form>
        {current && <button className="icon-btn sm" title="Open in default browser" onClick={() => openUrl(current)}><Icon name="external" size={13} /></button>}
      </div>
      {links.length > 0 && (
        <div className="rp-links">
          {links.slice(-6).map((l) => (
            <button key={l} className={`tag-btn ${l === current ? "on" : ""}`} onClick={() => onUrl(l)} title={l}>{l.replace(/^https?:\/\//, "").slice(0, 34)}</button>
          ))}
        </div>
      )}
      <div className="rp-frame">
        {blocked === current && current ? (
          <div className="empty">
            <h3>Opened in your browser</h3>
            {new URL(current).host} doesn't allow being shown inside other apps, so it opened in your default browser.
            <button className="btn sm" style={{ marginTop: 12 }} onClick={() => openUrl(current)}><Icon name="external" size={13} /> Open again</button>
          </div>
        ) : current ? (
          <iframe key={`${current}-${nonce}`} src={current} title="Run browser" />
        ) : (
          <div className="empty"><h3>Nothing open</h3>Links you click in this run open here. Dev servers it starts show up as chips above.</div>
        )}
      </div>
    </div>
  );
}

// ---------- terminal ----------

interface Term { el: HTMLDivElement; t: XTerm; fit: FitAddon; pty: string | null; exited: boolean }
const terms = new Map<string, Term>();

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function makeTerm(key: string, cwd: string): Term {
  const el = document.createElement("div");
  el.className = "term-host";
  el.style.height = "100%";
  const t = new XTerm({
    fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
    fontSize: 12,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 6000,
    theme: { background: cssVar("--bg") || "#0b0b0c", foreground: cssVar("--text") || "#ededed", cursor: cssVar("--accent") || "#6aa6ff", selectionBackground: "rgba(106,166,255,0.3)" },
  });
  const fit = new FitAddon();
  t.loadAddon(fit);
  const term: Term = { el, t, fit, pty: null, exited: false };
  terms.set(key, term);
  t.onData((d) => term.pty && api.ptyWrite(term.pty, d));
  t.onResize(({ cols, rows }) => term.pty && api.ptyResize(term.pty, cols, rows));
  on.pty((p) => {
    if (p.id !== term.pty) return;
    if (p.data) t.write(p.data);
    if (p.exit) { term.exited = true; t.write("\r\n\x1b[90m[process exited]\x1b[0m\r\n"); }
  });
  // Open once the element is in the page, so xterm can measure it.
  requestAnimationFrame(() => {
    t.open(el);
    try { fit.fit(); } catch {}
    api.ptyOpen(cwd, t.cols, t.rows).then((id) => (term.pty = id)).catch((e) => t.write(`\r\n\x1b[31m${e}\x1b[0m\r\n`));
  });
  return term;
}

export function RunTerminal({ sessionId, cwd }: { sessionId: string; cwd: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [gen, setGen] = useState(0);
  useEffect(() => {
    const key = `${sessionId}:${gen}`;
    const term = terms.get(key) ?? makeTerm(key, cwd);
    host.current!.appendChild(term.el);
    const ro = new ResizeObserver(() => { try { term.fit.fit(); } catch {} });
    ro.observe(host.current!);
    requestAnimationFrame(() => { try { term.fit.fit(); } catch {} term.t.focus(); });
    return () => {
      ro.disconnect();
      term.el.remove(); // keep the shell alive while you look at other tabs or runs
    };
  }, [sessionId, gen]);
  const restart = () => {
    const key = `${sessionId}:${gen}`;
    const t = terms.get(key);
    if (t) { if (t.pty) api.ptyClose(t.pty); t.t.dispose(); terms.delete(key); }
    setGen((g) => g + 1);
  };
  return (
    <div className="rp-files">
      <div className="rp-bar">
        <Icon name="term" size={13} />
        <span className="rp-title mute">{fmt.short(cwd)}</span>
        <button className="btn sm ghost" style={{ marginLeft: "auto" }} onClick={restart}>Restart</button>
      </div>
      <div ref={host} className="rp-term" />
    </div>
  );
}
