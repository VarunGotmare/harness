// Brain as a living map: every note is a star, grouped into constellations by
// kind, linked by the links between notes. Notes your agents looked up glow,
// and light up live when a running agent reads them.
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import Markdown from "react-markdown";
import { api, on, fmt, type BrainNode, type BrainUse } from "../api";
import { Icon } from "./Icon";

const KIND_COLORS: Record<string, string> = {
  "style-ref": "#f472b6", "website-ref": "#6aa6ff", "game-ref": "#f0a33a", library: "#3ecf8e", "asset-source": "#2fd3b4",
  tool: "#a78bfa", technique: "#c9f24d", advice: "#e8822e", idea: "#facc15", thought: "#94a3b8", todo: "#f2667f", project: "#ffffff", org: "#7dd3fc",
};
const colorOf = (k: string) => KIND_COLORS[k] ?? "#8e8e93";

interface N extends BrainNode { x: number; y: number; vx: number; vy: number; uses: number; last: number; hub: string }

export function BrainMap({ onReindexNeeded }: { onReindexNeeded: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [graph, setGraph] = useState<{ nodes: BrainNode[]; edges: [string, string][] } | null>(null);
  const [usage, setUsage] = useState<BrainUse[]>([]);
  const [hover, setHover] = useState<{ n: N; x: number; y: number } | null>(null);
  const [sel, setSel] = useState<N | null>(null);
  const [body, setBody] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const pulses = useRef(new Map<string, number>());
  const view = useRef({ x: -150, y: 0, k: 0.62 });
  const nodesRef = useRef<N[]>([]);
  const alpha = useRef(1);

  useEffect(() => {
    api.brainGraph().then(setGraph).catch(() => setGraph({ nodes: [], edges: [] }));
    api.brainUsage().then(setUsage).catch(() => {});
    const sub = on.event((e) => {
      const p: any = e.payload;
      if (p.kind === "tool_use" && /Second_Brain/i.test(p.name)) {
        const id = String(p.input?.id ?? "");
        if (id) pulses.current.set(id, performance.now());
        setUsage((u) => [{ session_id: e.session_id, ts: e.ts, tool: p.name.split("__").pop(), input: p.input, title: "" }, ...u]);
      }
    });
    return () => { sub.then((u) => u()); };
  }, []);

  const useBySlug = useMemo(() => {
    const m = new Map<string, { n: number; last: number; runs: Set<string> }>();
    for (const u of usage) {
      const id = String(u.input?.id ?? "");
      if (!id) continue;
      const r = m.get(id) ?? { n: 0, last: 0, runs: new Set() };
      r.n++;
      r.last = Math.max(r.last, u.ts);
      r.runs.add(u.title || u.session_id);
      m.set(id, r);
    }
    return m;
  }, [usage]);

  const kinds = useMemo(() => {
    const c = new Map<string, number>();
    for (const n of graph?.nodes ?? []) c.set(n.kind || "note", (c.get(n.kind || "note") ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [graph]);

  // Build the simulation once per graph.
  useEffect(() => {
    if (!graph) return;
    const hubs = kinds.map(([k], i) => {
      const a = (i / Math.max(1, kinds.length)) * Math.PI * 2;
      const r = 330 + (i % 3) * 110;
      return [k, { x: Math.cos(a) * r, y: Math.sin(a) * r }] as const;
    });
    const hubAt = new Map(hubs);
    nodesRef.current = graph.nodes.map((n) => {
      const h = hubAt.get(n.kind || "note") ?? { x: 0, y: 0 };
      const u = useBySlug.get(n.slug);
      return { ...n, hub: n.kind || "note", x: h.x + (Math.random() - 0.5) * 120, y: h.y + (Math.random() - 0.5) * 120, vx: 0, vy: 0, uses: u?.n ?? 0, last: u?.last ?? 0 };
    });
    alpha.current = 1;
    (nodesRef.current as any).hubs = hubAt;
  }, [graph]);

  useEffect(() => {
    for (const n of nodesRef.current) {
      const u = useBySlug.get(n.slug);
      n.uses = u?.n ?? 0;
      n.last = u?.last ?? 0;
    }
  }, [useBySlug]);

  // Simulation + render loop.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !graph) return;
    const ctx = cv.getContext("2d")!;
    let raf = 0;
    const byId = () => new Map(nodesRef.current.map((n) => [n.id, n]));
    let idx = byId();
    const edges = graph.edges;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      cv.width = r.width * devicePixelRatio;
      cv.height = r.height * devicePixelRatio;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    const ql = q.trim().toLowerCase();

    const tick = (now: number) => {
      const ns = nodesRef.current;
      if (idx.size !== ns.length) idx = byId();
      const hubs: Map<string, { x: number; y: number }> = (ns as any).hubs ?? new Map();
      // forces
      if (alpha.current > 0.01) {
        const a = alpha.current;
        for (let i = 0; i < ns.length; i++) {
          const n = ns[i];
          for (let j = i + 1; j < ns.length; j++) {
            const m = ns[j];
            let dx = n.x - m.x, dy = n.y - m.y;
            let d2 = dx * dx + dy * dy;
            if (d2 > 2500) continue;
            if (d2 < 1) { dx = Math.random(); dy = Math.random(); d2 = 1; }
            const f = (60 / d2) * a;
            n.vx += dx * f; n.vy += dy * f; m.vx -= dx * f; m.vy -= dy * f;
          }
          const h = hubs.get(n.hub);
          if (h) { n.vx += (h.x - n.x) * 0.03 * a; n.vy += (h.y - n.y) * 0.03 * a; }
        }
        for (const [s, t] of edges) {
          const a1 = idx.get(s), b1 = idx.get(t);
          if (!a1 || !b1) continue;
          const dx = b1.x - a1.x, dy = b1.y - a1.y;
          a1.vx += dx * 0.0005 * a; a1.vy += dy * 0.0005 * a; b1.vx -= dx * 0.0005 * a; b1.vy -= dy * 0.0005 * a;
        }
        for (const n of ns) { n.x += n.vx; n.y += n.vy; n.vx *= 0.6; n.vy *= 0.6; }
        alpha.current *= 0.985;
      }
      // draw
      const W = cv.width, H = cv.height, dpr = devicePixelRatio;
      const v = view.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.setTransform(dpr * v.k, 0, 0, dpr * v.k, W / 2 + v.x * dpr, H / 2 + v.y * dpr);
      const t = now / 1000;
      ctx.lineWidth = 1 / v.k;
      ctx.strokeStyle = "rgba(160,160,190,0.07)";
      ctx.beginPath();
      for (const [s, e] of edges) {
        const a1 = idx.get(s), b1 = idx.get(e);
        if (!a1 || !b1) continue;
        ctx.moveTo(a1.x, a1.y);
        ctx.lineTo(b1.x, b1.y);
      }
      ctx.stroke();
      // hub labels
      ctx.font = `${11 / v.k}px Inter Variable, sans-serif`;
      ctx.textAlign = "center";
      for (const [k, h] of hubs) {
        ctx.fillStyle = kind && kind !== k ? "rgba(140,140,150,0.15)" : "rgba(200,200,210,0.55)";
        ctx.fillText(k, h.x, h.y - 95);
      }
      for (const n of ns) {
        const dim = (kind && n.hub !== kind) || (ql && !(n.title.toLowerCase().includes(ql) || n.tags.toLowerCase().includes(ql)));
        const col = colorOf(n.kind);
        const pulse = pulses.current.get(n.slug);
        const p = pulse ? Math.max(0, 1 - (now - pulse) / 4000) : 0;
        const fresh = n.last && Date.now() - n.last < 3600_000 ? 1 : 0;
        const s = 4.5 + Math.min(7, n.uses * 1.6) + p * 6;
        ctx.globalAlpha = dim ? 0.12 : 1;
        if ((n.uses || p) && !dim) {
          ctx.shadowColor = col;
          ctx.shadowBlur = (10 + p * 30 + fresh * Math.sin(t * 3) * 6) * v.k;
        } else ctx.shadowBlur = 0;
        ctx.fillStyle = col;
        const r = s / 2;
        ctx.beginPath();
        ctx.roundRect(n.x - r, n.y - r, s, s, Math.min(2.5, r));
        ctx.fill();
        if (p > 0) {
          ctx.strokeStyle = col;
          ctx.globalAlpha = p;
          ctx.lineWidth = 1.5 / v.k;
          ctx.beginPath();
          ctx.arc(n.x, n.y, s + (1 - p) * 26, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (sel?.id === n.id) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 1.5 / v.k;
          ctx.strokeRect(n.x - r - 3, n.y - r - 3, s + 6, s + 6);
        }
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [graph, kind, q, sel]);

  // Pan, zoom, hover, click.
  const toWorld = (e: React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const v = view.current;
    return { x: (e.clientX - r.left - r.width / 2 - v.x) / v.k, y: (e.clientY - r.top - r.height / 2 - v.y) / v.k };
  };
  const hit = (e: React.MouseEvent) => {
    const w = toWorld(e);
    let best: N | null = null, bd = 12 / view.current.k;
    for (const n of nodesRef.current) {
      const d = Math.hypot(n.x - w.x, n.y - w.y);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  };
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (!sel) return;
    setBody("");
    api.brainNote(sel.id).then(setBody).catch(() => setBody(""));
  }, [sel?.id]);

  const selUse = sel ? useBySlug.get(sel.slug) : null;
  const recent = usage.slice(0, 14);

  if (graph && !graph.nodes.length) {
    return (
      <div className="empty" style={{ paddingTop: 120 }}>
        <h3>Your brain map is empty</h3>
        <p className="sub">VZN pulls your second brain from GitHub on launch. If it's still empty, pull now.</p>
        <button className="btn" onClick={onReindexNeeded}><Icon name="refresh" /> Pull from GitHub</button>
      </div>
    );
  }

  return (
    <div className="bmap">
      <canvas
        ref={canvas}
        onWheel={(e) => {
          const v = view.current;
          const k = Math.min(4, Math.max(0.25, v.k * (e.deltaY < 0 ? 1.1 : 0.9)));
          v.x *= k / v.k; v.y *= k / v.k; v.k = k;
        }}
        onMouseDown={(e) => (drag.current = { x: e.clientX, y: e.clientY, moved: false })}
        onMouseUp={(e) => {
          if (drag.current && !drag.current.moved) setSel(hit(e));
          drag.current = null;
        }}
        onMouseLeave={() => { drag.current = null; setHover(null); }}
        onMouseMove={(e) => {
          if (drag.current) {
            const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
            if (Math.abs(dx) + Math.abs(dy) > 2) drag.current.moved = true;
            view.current.x += dx; view.current.y += dy;
            drag.current.x = e.clientX; drag.current.y = e.clientY;
            return;
          }
          const n = hit(e);
          const r = canvas.current!.getBoundingClientRect();
          setHover(n ? { n, x: e.clientX - r.left, y: e.clientY - r.top } : null);
        }}
      />
      <div className="bmap-hud">
        <div className="url glass" style={{ maxWidth: 280, flex: "none", width: 280 }}>
          <Icon name="search" size={13} style={{ color: "var(--mute)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find among ${graph?.nodes.length ?? 0} notes`} />
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", maxWidth: "calc(100% - 660px)", alignContent: "flex-start" }}>
          {kinds.slice(0, 10).map(([k, c]) => (
            <button key={k} className={`tag-btn glass ${kind === k ? "on" : ""}`} onClick={() => setKind(kind === k ? null : k)}>
              <span className="proj-dot" style={{ background: colorOf(k), marginRight: 5 }} />{k} <span className="mute">{c}</span>
            </button>
          ))}
        </div>
      </div>
      {hover && !drag.current && (
        <div className="tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <b>{hover.n.title}</b>
          <div className="mute">{hover.n.kind}{hover.n.uses ? ` · used ${hover.n.uses}× by agents` : ""}</div>
        </div>
      )}
      <div className="bmap-panel">
        <AnimatePresence mode="wait">
          {sel ? (
            <motion.div key={sel.id} className="glass" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ type: "spring", stiffness: 400, damping: 34 }}>
              <div className="card-h" style={{ paddingBottom: 10 }}>
                <span className="proj-dot" style={{ background: colorOf(sel.kind) }} />
                <h3 style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{sel.title}</h3>
                <button className="btn ghost sm" onClick={() => setSel(null)}><Icon name="x" size={13} /></button>
              </div>
              <div style={{ padding: "0 20px 10px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span className="tag">{sel.kind || "note"}</span>
                {selUse && <span className="pill blue">used {selUse.n}× · {fmt.ago(selUse.last)} ago</span>}
              </div>
              {selUse && <div className="sub" style={{ padding: "0 20px 10px", fontSize: 12 }}>By: {[...selUse.runs].slice(0, 4).join(" · ")}</div>}
              <div className="msg-text sel" style={{ padding: "0 20px 20px", overflowY: "auto", flex: 1, fontSize: 12.5 }}>
                {body ? <Markdown>{body.replace(/^---[\s\S]*?---\n/, "").slice(0, 8000)}</Markdown> : <span className="shimmer">Loading note…</span>}
              </div>
            </motion.div>
          ) : (
            <motion.div key="activity" className="glass" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} style={{ maxHeight: "100%", overflow: "auto" }}>
              <div className="card-h" style={{ paddingBottom: 6 }}><Icon name="bolt" size={14} /><h3>Agent lookups</h3><div className="right sub">{usage.length}</div></div>
              <div className="card-b receipt" style={{ paddingTop: 6 }}>
                {recent.map((u, i) => (
                  <motion.div key={`${u.ts}-${i}`} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }}>
                    <span className="k">{u.tool}</span>
                    <span className="sub" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{String(u.input?.id ?? u.input?.query ?? u.input?.project ?? u.input?.about ?? "")}</span>
                    <span className="mute">{fmt.ago(u.ts)}</span>
                  </motion.div>
                ))}
                {!recent.length && <div className="mute">When an agent searches or reads your brain, it shows up here and the note lights up on the map.</div>}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
