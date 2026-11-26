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
      <div className="col">
        <div className="head">
          <div className="caps">Second brain · {count} notes indexed</div>
          <h2>Search your brain</h2>
          <input
            className="input"
            style={{ width: "100%" }}
            placeholder="pixel art, three.js, dashboard…"
            value={q}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm" onClick={reindex}>Reindex local notes</button>
            <span className="mono faint">{msg}</span>
          </div>
        </div>
        <div className="hits">
          {hits.map((h) => (
            <div key={h.path} className={`hit ${sel === h.path ? "on" : ""}`} onClick={() => setSel(h.path)}>
              <div className="ht">
                {h.title} {h.kind && <span className="chip" style={{ marginLeft: 6 }}>{h.kind}</span>}
              </div>
              <div className="hs">{highlight(h.snippet)}</div>
            </div>
          ))}
          {!count && (
            <div className="hit mute" style={{ cursor: "default" }}>
              Point Settings → Brain folder at your local second-brain repo, then hit Reindex. Capture and brief below
              work without it, through your Second Brain connector.
            </div>
          )}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div className="brain-actions">
          <div>
            <span className="caps">Capture to brain</span>
            <textarea
              className="input"
              placeholder="A link, idea, tool or thought…"
              value={capture}
              onChange={(e) => setCapture(e.target.value)}
            />
            <button className="btn primary" onClick={() => act("capture", capture)} disabled={!capture.trim()}>
              File it
            </button>
          </div>
          <div>
            <span className="caps">Brief me before I build</span>
            <textarea
              className="input"
              placeholder="e.g. a pixel-art cricket browser game in three.js"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
            />
            <button className="btn" onClick={() => act("brief", about)} disabled={!about.trim()}>
              Get briefing
            </button>
          </div>
        </div>
        <div className="note sel">
          {sel ? (
            <div className="msg-text">
              <div className="caps" style={{ marginBottom: 10 }}>{sel}</div>
              <Markdown>{stripFrontmatter(body)}</Markdown>
            </div>
          ) : (
            <div className="empty" style={{ marginTop: 80 }}>
              <h3>Your taste, on tap</h3>
              <div className="mono">
                Search notes on the left. Capture and brief run as Claude sessions with your
                <br />
                Second Brain connector, so they show up under Runs ({brainRuns} so far).
              </div>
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
