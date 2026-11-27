// File viewer: a lazy folder tree and a read-only viewer with syntax colours,
// rendered markdown and image previews. Files agents touched get a coloured dot.
import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import Markdown from "react-markdown";
import hljs from "highlight.js/lib/common";
import { api, fmt, type DirEntry, type FileBody, type FileStat } from "../api";
import { Icon } from "./Icon";

export const LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", rs: "rust", py: "python",
  json: "json", css: "css", scss: "scss", html: "xml", xml: "xml", svg: "xml", md: "markdown", yml: "yaml", yaml: "yaml", toml: "ini",
  sh: "bash", zsh: "bash", go: "go", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", cs: "csharp", rb: "ruby",
  php: "php", sql: "sql", lua: "lua", diff: "diff",
};

function rel(root: string, p: string) {
  return p.startsWith(root) ? p.slice(root.length).replace(/^[\\/]/, "") : p;
}

function Node({
  entry, depth, root, sel, onSel, touched,
}: { entry: DirEntry; depth: number; root: string; sel: string; onSel: (e: DirEntry) => void; touched: Map<string, FileStat> }) {
  const [openDir, setOpen] = useState(false);
  const [kids, setKids] = useState<DirEntry[] | null>(null);
  const t = touched.get(rel(root, entry.path));
  const toggle = async () => {
    if (!entry.dir) return onSel(entry);
    if (!kids) setKids(await api.listDir(entry.path).catch(() => []));
    setOpen(!openDir);
  };
  return (
    <>
      <div className={`tree-row ${sel === entry.path ? "on" : ""}`} style={{ paddingLeft: 8 + depth * 14, opacity: entry.heavy ? 0.55 : 1 }} onClick={toggle}>
        <span className={`tw ${openDir ? "open" : ""}`}>{entry.dir && <Icon name="chev" size={11} />}</span>
        <Icon name={entry.dir ? "folder" : "file"} size={13} style={{ color: entry.dir ? "var(--accent)" : "var(--mute)" }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{entry.name}</span>
        {t && <span className="touch" style={{ background: t.writes ? "var(--amber)" : t.edits ? "var(--green)" : "var(--blue)" }} title={`${t.reads} reads · ${t.edits} edits · ${t.writes} writes by agents`} />}
      </div>
      <AnimatePresence initial={false}>
        {openDir && kids && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} style={{ overflow: "hidden" }}>
            {kids.map((k) => <Node key={k.path} entry={k} depth={depth + 1} root={root} sel={sel} onSel={onSel} touched={touched} />)}
            {!kids.length && <div className="tree-row mute" style={{ paddingLeft: 30 + depth * 14 }}>empty</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function Files({ root, setRoot, sessionId }: { root: string; setRoot: (p: string) => void; sessionId: string | null }) {
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [sel, setSel] = useState<DirEntry | null>(null);
  const [body, setBody] = useState<FileBody | null>(null);
  const [err, setErr] = useState("");
  const [raw, setRaw] = useState(false);
  const [stats, setStats] = useState<FileStat[]>([]);

  useEffect(() => {
    setSel(null);
    setBody(null);
    api.listDir(root).then(setEntries).catch((e) => setErr(String(e)));
    api.fileStats(null).then(setStats).catch(() => {});
  }, [root]);
  const touched = useMemo(() => new Map(stats.map((s) => [s.path, s])), [stats]);

  const pick = async (e: DirEntry) => {
    setSel(e);
    setBody(null);
    setErr("");
    setRaw(false);
    try {
      setBody(await api.readFile(e.path));
    } catch (x) {
      setErr(String(x));
    }
  };

  const ext = sel?.name.split(".").pop()?.toLowerCase() ?? "";
  const html = useMemo(() => {
    if (body?.kind !== "text" || body.text.length > 400_000) return null;
    try {
      const lang = LANG[ext];
      return (lang && hljs.getLanguage(lang) ? hljs.highlight(body.text, { language: lang }) : hljs.highlightAuto(body.text.slice(0, 60000))).value;
    } catch {
      return null;
    }
  }, [body, ext]);

  const browse = async () => {
    const d = await open({ directory: true, multiple: false, defaultPath: root || undefined });
    if (typeof d === "string") setRoot(d);
  };

  return (
    <div className="files">
      <div className="tree">
        <div className="tree-row" style={{ color: "var(--text)", fontWeight: 600, marginBottom: 4 }} onClick={browse} title="Open another folder">
          <Icon name="folder" size={13} style={{ color: "var(--accent)" }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fmt.base(root) || root}</span>
          <span className="mute" style={{ marginLeft: "auto", fontWeight: 400, fontSize: 11.5 }}>change</span>
        </div>
        {entries.map((e) => <Node key={e.path} entry={e} depth={0} root={root} sel={sel?.path ?? ""} onSel={pick} touched={touched} />)}
        {err && !sel && <div className="err" style={{ padding: 10 }}>{err}</div>}
      </div>
      <div className="viewer">
        {sel ? (
          <>
            <div className="viewer-h">
              <Icon name="file" />
              <b style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rel(root, sel.path)}</b>
              <span className="mute">{fmt.bytes(sel.size)}</span>
              <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                {ext === "md" && body?.kind === "text" && (
                  <div className="seg">
                    <button className={!raw ? "on" : ""} onClick={() => setRaw(false)}>Preview</button>
                    <button className={raw ? "on" : ""} onClick={() => setRaw(true)}>Source</button>
                  </div>
                )}
                <button className="btn sm" onClick={() => revealItemInDir(sel.path)}>Reveal</button>
                <button className="btn sm" onClick={() => openPath(sel.path)}><Icon name="external" size={13} /> Open</button>
              </div>
            </div>
            <motion.div className="viewer-b sel" key={sel.path} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
              {err && <div className="err" style={{ padding: 16 }}>{err}</div>}
              {!body && !err && <div className="empty"><span className="shimmer">Opening…</span></div>}
              {body?.kind === "image" && <div className="img-view"><img src={body.data} alt={sel.name} /></div>}
              {body?.kind === "binary" && <div className="empty"><h3>Binary file</h3>Open it in its own app.</div>}
              {body?.kind === "text" && ext === "md" && !raw && <div className="md-view msg-text"><Markdown>{body.text}</Markdown></div>}
              {body?.kind === "text" && (ext !== "md" || raw) && (
                <pre className="code-view">
                  {splitLines(html ?? escapeHtml(body.text)).map((l, i) => (
                    <span key={i} className="ln" dangerouslySetInnerHTML={{ __html: l || " " }} />
                  ))}
                </pre>
              )}
              {body?.kind === "text" && body.truncated && <div className="mute" style={{ padding: "0 18px 18px" }}>Showing the first 2 MB.</div>}
            </motion.div>
          </>
        ) : (
          <div className="empty" style={{ margin: "auto" }}>
            <h3>Pick a file</h3>
            Dots show files agents touched: <span className="green">edited</span>, <span className="amber">written</span>, <span style={{ color: "var(--blue)" }}>read</span>.
            {sessionId ? null : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** Split highlighted HTML into lines, re-opening spans that cross a line break. */
export function splitLines(html: string) {
  const out: string[] = [];
  let stack: string[] = [];
  for (const line of html.split("\n")) {
    const prefix = stack.join("");
    for (const m of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (m[0] === "</span>") stack.pop();
      else stack.push(m[0]);
    }
    out.push(prefix + line + "</span>".repeat(stack.length));
    stack = [...stack];
  }
  return out;
}

export function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
