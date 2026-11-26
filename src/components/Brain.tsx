import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import { api, type BrainHit, type Session } from "../api";

export function Brain({ onStarted, sessions }: { onStarted: (id: string) => void; sessions: Session[] }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<BrainHit[]>([]);
  const [count, setCount] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [capture, setCapture] = useState("");
  const [about, setAbout] = useState("");
  const [msg, setMsg] = useState("");

  const search = (query: string) =>
    api
      .brainSearch(query)
      .then((r) => {
        setHits(r.hits);
        setCount(r.count);
      })
      .catch((e) => setMsg(String(e)));

  useEffect(() => {
    const t = setTimeout(() => search(q), 120);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (sel) api.brainNote(sel).then(setBody);
  }, [sel]);

  const reindex = async () => {
    setMsg("Indexing…");
    try {
      const n = await api.brainReindex();
      setMsg(`Indexed ${n} notes`);
      search(q);
    } catch (e) {
      setMsg(String(e));
    }
  };

  const act = async (action: "capture" | "brief", text: string) => {
    if (!text.trim()) return;
    setMsg("");
    try {
      const id = await api.brainAction(action, text);
      onStarted(id);
    } catch (e) {
      setMsg(String(e));
    }
  };

  const brainRuns = sessions.filter((s) => s.title.startsWith("Brain ·")).length;

  return (
    <div className="brain">
      <div className="card">
        <div className="card-h" style={{ flexDirection: "column", alignItems: "stretch", gap: 10, paddingBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <h3>Search your brain</h3>
            <span className="sub" style={{ marginLeft: "auto", fontSize: 12.5 }}>{count} notes indexed</span>
          </div>
          <input className="input" placeholder="pixel art, three.js, dashboard…" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button className="btn sm" onClick={reindex}>Reindex local notes</button>
            <span className="mute" style={{ fontSize: 12 }}>{msg}</span>
          </div>
        </div>
        <div className="hits" style={{ maxHeight: "calc(100vh - 250px)", overflowY: "auto" }}>
          {hits.map((h) => (
            <div key={h.path} className={`hit ${sel === h.path ? "on" : ""}`} onClick={() => setSel(h.path)}>
              <div className="ht">{h.title}{h.kind && <span className="tag">{h.kind}</span>}</div>
              <div className="hs">{highlight(h.snippet)}</div>
            </div>
          ))}
          {!count && (
            <div className="hit sub" style={{ cursor: "default" }}>
              Set Settings → Brain folder to your local second-brain repo, then Reindex. Capture and briefing work without it, through your Second Brain connector.
            </div>
          )}
        </div>
      </div>
      <div className="stack">
        <div className="brain-actions">
          <div className="card">
            <div className="card-h"><h3>Capture</h3><span className="sub">file it in your brain</span></div>
            <div className="card-b">
              <textarea className="input" placeholder="A link, idea, tool or thought…" value={capture} onChange={(e) => setCapture(e.target.value)} />
              <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => act("capture", capture)} disabled={!capture.trim()}>File it</button>
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h3>Brief me</h3><span className="sub">before you build</span></div>
            <div className="card-b">
              <textarea className="input" placeholder="e.g. a pixel-art cricket browser game in three.js" value={about} onChange={(e) => setAbout(e.target.value)} />
              <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => act("brief", about)} disabled={!about.trim()}>Get briefing</button>
            </div>
          </div>
        </div>
        <div className="card sel">
          {sel ? (
            <div className="card-b msg-text">
              <div className="mute" style={{ fontSize: 12, marginBottom: 10 }}>{sel}</div>
              <Markdown>{stripFrontmatter(body)}</Markdown>
            </div>
          ) : (
            <div className="empty">
              <h3>Your taste, on tap</h3>
              Search notes on the left. Capture and briefing run as Claude sessions with your Second Brain
              <br />
              connector, so they show up under Runs ({brainRuns} so far).
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function stripFrontmatter(s: string) {
  return s.startsWith("---") ? s.replace(/^---[\s\S]*?\n---\n?/, "") : s;
}

function highlight(s: string) {
  const parts = s.split(/(«[^»]*»)/g);
  return parts.map((p, i) => (p.startsWith("«") ? <mark key={i}>{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>));
}
