// Local projects: a folder, standing instructions and pinned Second Brain notes
// that every run in the project gets, plus its runs and the files they made.
import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { api, fmt, type BrainHit, type FileStat, type Project, type Session } from "../api";
import { Icon } from "./Icon";
import { itemV, pageV } from "./ui";

const COLORS = ["#6aa6ff", "#3ecf8e", "#c9f24d", "#a78bfa", "#f0a33a", "#f2667f", "#2fd3b4", "#f472b6"];

export function ProjectView({
  project,
  sessions,
  onSaved,
  onDeleted,
  onOpen,
  onNew,
}: {
  project: Project | null;
  sessions: Session[];
  onSaved: (p: Project) => void;
  onDeleted: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [p, setP] = useState<Partial<Project>>(project ?? { name: "", cwd: "", instructions: "", color: COLORS[0], notes: [] });
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<BrainHit[]>([]);
  const [msg, setMsg] = useState("");
  const [outputs, setOutputs] = useState<(FileStat & { cwd: string })[]>([]);
  const runs = useMemo(() => (project ? sessions.filter((s) => s.project_id === project.id) : []), [sessions, project]);

  useEffect(() => {
    if (!q.trim()) return setHits([]);
    const t = setTimeout(() => api.brainSearch(q).then((r) => setHits(r.hits.slice(0, 6))).catch(() => {}), 150);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    (async () => {
      const all = new Map<string, FileStat & { cwd: string }>();
      for (const s of runs.slice(0, 30)) {
        for (const f of await api.fileStats(s.id).catch(() => [] as FileStat[])) {
          if (!f.writes && !f.edits) continue;
          const key = `${s.cwd}/${f.path}`;
          const prev = all.get(key);
          all.set(key, prev ? { ...prev, writes: prev.writes + f.writes, edits: prev.edits + f.edits, last_ts: Math.max(prev.last_ts, f.last_ts) } : { ...f, cwd: s.cwd });
        }
      }
      setOutputs([...all.values()].sort((a, b) => b.last_ts - a.last_ts).slice(0, 24));
    })();
  }, [runs.length]);

  const save = async () => {
    setMsg("");
    if (!p.name?.trim() || !p.cwd) return setMsg("Give it a name and a folder.");
    try {
      const saved = await api.saveProject(p);
      setP(saved);
      onSaved(saved);
      setMsg("Saved");
    } catch (e) {
      setMsg(String(e));
    }
  };
  const browse = async () => {
    const d = await open({ directory: true, multiple: false, defaultPath: p.cwd || undefined });
    if (typeof d === "string") setP((x) => ({ ...x, cwd: d, name: x.name || fmt.base(d) }));
  };
  const spend = runs.reduce((a, s) => a + s.cost_usd, 0);

  return (
    <motion.div className="pad" variants={pageV} initial="hidden" animate="show" style={{ maxWidth: 1180, margin: "0 auto", width: "100%" }}>
      <motion.div className="s-head" variants={itemV}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="s-title">
            <span className="proj-dot" style={{ width: 14, height: 14, borderRadius: 4, background: p.color || "var(--accent)" }} />
            <input
              className="input"
              style={{ fontSize: 24, fontWeight: 600, background: "transparent", border: "1px solid transparent", padding: "2px 6px", flex: 1, letterSpacing: "-0.02em" }}
              placeholder="Project name"
              value={p.name ?? ""}
              onChange={(e) => setP({ ...p, name: e.target.value })}
            />
          </div>
          {project && <div className="s-meta"><span>{runs.length} runs</span><span>{fmt.usd(spend)} spent</span><span>{outputs.length} files made or changed</span></div>}
        </div>
        <div className="right">
          {project && <button className="btn ghost" onClick={async () => { if (confirm(`Delete project "${project.name}"? Its runs stay.`)) { await api.deleteProject(project.id); onDeleted(); } }}><Icon name="trash" /></button>}
          {project && <button className="btn" onClick={onNew}><Icon name="plus" /> New run here</button>}
          <button className="btn primary" onClick={save}>{project ? "Save" : "Create project"}</button>
        </div>
      </motion.div>
      {msg && <div className={msg === "Saved" ? "green" : "err"} style={{ fontSize: 12.5 }}>{msg}</div>}

      <motion.div className="cols" style={{ gridTemplateColumns: "minmax(0,1fr) 380px" }} variants={itemV}>
        <div className="stack">
          <div className="card">
            <div className="card-h"><h3>Setup</h3></div>
            <div className="card-b form" style={{ gridTemplateColumns: "140px 1fr" }}>
              <div className="h">Folder</div>
              <button className="chip" style={{ justifySelf: "start", maxWidth: "100%" }} onClick={browse}><Icon name="folder" size={13} /><span>{p.cwd ? fmt.short(p.cwd) : "Pick a folder"}</span></button>
              <div className="h">Colour</div>
              <div className="swatches">
                {COLORS.map((c) => <span key={c} className={`swatch ${p.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setP({ ...p, color: c })} />)}
              </div>
              <div className="h" style={{ alignSelf: "start", paddingTop: 8 }}>Instructions<div className="d" style={{ fontWeight: 400 }}>Added to every run in this project</div></div>
              <textarea
                className="input"
                style={{ minHeight: 130, resize: "vertical" }}
                placeholder="e.g. This is my portfolio site. Astro + Tailwind. Keep the PXLVZN look. Never touch /content."
                value={p.instructions ?? ""}
                onChange={(e) => setP({ ...p, instructions: e.target.value })}
              />
            </div>
          </div>

          {project && (
            <div className="card">
              <div className="card-h"><h3>Runs</h3><div className="right sub">{runs.length}</div></div>
              <div style={{ marginTop: 10 }}>
                {runs.map((s) => (
                  <div key={s.id} className="step-h" style={{ borderTop: "1px solid var(--line)" }} onClick={() => onOpen(s.id)}>
                    <span className={`dot ${s.status}`} />
                    <span className="arg" style={{ color: "var(--text)" }}>{s.title}</span>
                    <span className="meta">{fmt.ago(s.updated_at)} · {fmt.usd(s.cost_usd)}</span>
                  </div>
                ))}
                {!runs.length && <div className="empty">No runs yet. Pick this project on the home screen or move a run here from its header.</div>}
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-h"><span style={{ color: "var(--violet)", display: "flex" }}><Icon name="brain" size={16} /></span><h3>Pinned brain notes</h3></div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <AnimatePresence initial={false}>
                {(p.notes ?? []).map((n) => (
                  <motion.div key={n} className="msg-tool" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }}>
                    <Icon name="file" size={13} />
                    <b style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{fmt.base(n).replace(/\.md$/, "").replace(/-/g, " ")}</b>
                    <button className="btn ghost sm" style={{ marginLeft: "auto" }} onClick={() => setP({ ...p, notes: (p.notes ?? []).filter((x) => x !== n) })}><Icon name="x" size={12} /></button>
                  </motion.div>
                ))}
              </AnimatePresence>
              <input className="input" placeholder="Search your brain to pin a note" value={q} onChange={(e) => setQ(e.target.value)} />
              {hits.map((h) => (
                <div key={h.path} className="menu-item" onClick={() => { setP({ ...p, notes: [...new Set([...(p.notes ?? []), h.path])] }); setQ(""); }}>
                  <div><div>{h.title}</div><div className="menu-note">{h.kind}</div></div>
                  <Icon name="plus" size={13} />
                </div>
              ))}
              <div className="mute" style={{ fontSize: 12 }}>Pinned notes are read from your local brain index and handed to Claude at the start of each run.</div>
            </div>
          </div>

          {project && (
            <div className="card">
              <div className="card-h"><h3>Outputs</h3><span className="sub">files runs made or changed</span></div>
              <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 2, paddingTop: 10 }}>
                {outputs.map((f) => (
                  <div key={f.cwd + f.path} className="tree-row" onClick={() => openPath(f.path.startsWith("/") ? f.path : `${f.cwd}/${f.path}`)} title="Open in its app">
                    <span className="touch" style={{ background: f.writes ? "var(--amber)" : "var(--green)", marginLeft: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{f.path}</span>
                    <span className="mute" style={{ marginLeft: "auto", fontSize: 11.5 }}>{fmt.ago(f.last_ts)}</span>
                  </div>
                ))}
                {!outputs.length && <div className="mute">Nothing yet.</div>}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
