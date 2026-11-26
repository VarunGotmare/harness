// Build observatory: every file an agent touched becomes a 5x5 glyph of rounded
// squares. More touches fill more squares (spiralling out from the centre),
// colour is the dominant action (green edit, amber write/new, blue read-only),
// and a glyph glows for a few seconds after it's touched, so the repo visibly grows.
import { useEffect, useRef, useState } from "react";
import { api, on, type FileStat, type Session } from "../api";

const SPIRAL = (() => {
  const cells: [number, number, number][] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) cells.push([x, y, Math.hypot(x - 2, y - 2) + Math.atan2(y - 2, x - 2) / 20]);
  return cells.sort((a, b) => a[2] - b[2]).map(([x, y]) => [x, y] as const);
})();

const COLORS = { edit: "#3ecf8e", write: "#f0a33a", read: "#6aa6ff" };

interface Glyph { f: FileStat; x: number; y: number; size: number }

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

export function Observatory({ sessions, sessionId, compact }: { sessions?: Session[]; sessionId?: string; compact?: boolean }) {
  const [scope, setScope] = useState<string | null>(sessionId ?? null);
  const [stats, setStats] = useState<FileStat[]>([]);
  const [tip, setTip] = useState<{ x: number; y: number; f: FileStat } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const glyphs = useRef<Glyph[]>([]);
  const pulses = useRef<Map<string, number>>(new Map());
  const labels = useRef<{ text: string; x: number; y: number }[]>([]);

  useEffect(() => setScope(sessionId ?? null), [sessionId]);

  useEffect(() => {
    let alive = true;
    api.fileStats(scope).then((s) => alive && setStats(s));
    const sub = on.touch((t) => {
      if (scope && t.session_id !== scope) return;
      pulses.current.set(t.path, performance.now());
      setStats((prev) => {
        const i = prev.findIndex((x) => x.path === t.path);
        const base = i >= 0 ? prev[i] : { path: t.path, reads: 0, edits: 0, writes: 0, last_ts: t.ts };
        const f = { ...base, last_ts: t.ts };
        if (t.tool === "Read" || t.tool === "NotebookRead") f.reads++;
        else if (t.tool === "Write") f.writes++;
        else f.edits++;
        if (i >= 0) return prev.map((x, j) => (j === i ? f : x));
        return [...prev, f].sort((a, b) => a.path.localeCompare(b.path));
      });
    });
    return () => {
      alive = false;
      sub.then((u) => u());
    };
  }, [scope]);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    let raf = 0;
    const dot = compact ? 3 : 7;
    const gap = compact ? 2 : 3;
    const glyph = 5 * dot + 4 * gap;
    const cellW = compact ? glyph + 6 : 110;
    const cellH = compact ? glyph + 6 : glyph + 32;
    const labelH = compact ? 18 : 26;

    const layout = () => {
      const dpr = window.devicePixelRatio || 1;
      if (!wrap.current) return null;
      const w = wrap.current.clientWidth;
      const groups = new Map<string, FileStat[]>();
      for (const f of stats) {
        const parts = f.path.split("/").filter(Boolean);
        const key = parts.length > 1 ? parts[0] : "root";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(f);
      }
      const gl: Glyph[] = [];
      const lb: { text: string; x: number; y: number }[] = [];
      let x = 0, y = 0, rowH = 0;
      for (const [name, files] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
        const cols = Math.max(1, Math.min(compact ? 8 : 6, Math.ceil(Math.sqrt(files.length * (compact ? 1.6 : 1)))));
        const rows = Math.ceil(files.length / cols);
        const gw = cols * cellW;
        const gh = rows * cellH + labelH;
        if (x + gw > w && x > 0) { x = 0; y += rowH + (compact ? 10 : 18); rowH = 0; }
        lb.push({ text: `${name}  ${files.length}`, x, y: y + 12 });
        files.forEach((f, i) => gl.push({ f, x: x + (i % cols) * cellW, y: y + labelH + Math.floor(i / cols) * cellH, size: glyph }));
        x += gw + (compact ? 14 : 28);
        rowH = Math.max(rowH, gh);
      }
      const h = stats.length ? y + rowH + 4 : compact ? 0 : 120;
      c.width = w * dpr;
      c.height = Math.max(1, h) * dpr;
      c.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      glyphs.current = gl;
      labels.current = lb;
    };

    const css = getComputedStyle(document.documentElement);
    const tok = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
    const T = { sub: tok("--sub", "#a1a1a6"), off: tok("--line", "#242427"), text: tok("--text", "#ededed"), mute: tok("--mute", "#6e6e73") };
    const draw = () => {
      const now = performance.now();
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.font = `500 ${compact ? 11 : 12}px "Inter Variable", system-ui, sans-serif`;
      ctx.fillStyle = T.sub;
      for (const l of labels.current) ctx.fillText(l.text, l.x, l.y);
      let anyPulse = false;
      for (const g of glyphs.current) {
        const { f } = g;
        const total = f.reads + f.edits + f.writes;
        const kind = f.edits >= f.writes && f.edits > 0 ? "edit" : f.writes > 0 ? "write" : "read";
        const color = COLORS[kind];
        const lit = Math.min(25, Math.max(1, Math.ceil(Math.log2(1 + total) * 5)));
        const p = pulses.current.get(f.path);
        const age = p ? (now - p) / 1000 : 99;
        const glow = age < 6 ? 1 - age / 6 : 0;
        if (glow > 0) anyPulse = true;
        for (let i = 0; i < 25; i++) {
          const [cx, cy] = SPIRAL[i];
          const px = g.x + cx * (dot + gap);
          const py = g.y + cy * (dot + gap);
          if (i < lit) {
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.5 + 0.5 * (1 - i / 25);
            ctx.shadowColor = color;
            ctx.shadowBlur = glow * 14;
          } else {
            ctx.fillStyle = T.off;
            ctx.globalAlpha = 1;
            ctx.shadowBlur = 0;
          }
          rr(ctx, px, py, dot, dot, compact ? 1 : 2);
        }
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
        if (!compact) {
          const name = f.path.split("/").pop() ?? f.path;
          ctx.font = '12px "Inter Variable", system-ui, sans-serif';
          ctx.fillStyle = glow > 0 ? color : T.text;
          ctx.fillText(name.length > 15 ? name.slice(0, 14) + "…" : name, g.x, g.y + g.size + 18);
          ctx.fillStyle = T.mute;
          ctx.fillText(`${total}×`, g.x + g.size + 8, g.y + 11);
        }
      }
      if (anyPulse) raf = requestAnimationFrame(draw);
    };

    layout();
    draw();
    const ro = new ResizeObserver(() => { layout(); draw(); });
    ro.observe(wrap.current!);
    const kick = setInterval(() => { cancelAnimationFrame(raf); draw(); }, 1000);
    return () => { ro.disconnect(); cancelAnimationFrame(raf); clearInterval(kick); };
  }, [stats, compact]);

  const onMove = (e: React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const g = glyphs.current.find((g) => x >= g.x - 2 && x <= g.x + g.size + 2 && y >= g.y - 2 && y <= g.y + g.size + 2);
    setTip(g ? { x: x + 14, y: y + 10, f: g.f } : null);
  };

  return (
    <div>
      {!compact && sessions && (
        <div style={{ marginBottom: 14 }}>
          <select className="input" value={scope ?? ""} onChange={(e) => setScope(e.target.value || null)}>
            <option value="">All runs · {stats.length} files</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{s.title.slice(0, 60)}</option>)}
          </select>
        </div>
      )}
      <div className="obs" ref={wrap} onMouseMove={onMove} onMouseLeave={() => setTip(null)}>
        <canvas ref={canvas} />
        {!stats.length && (
          compact ? <div className="mute" style={{ fontSize: 12.5 }}>No files yet</div> :
          <div className="empty" style={{ position: "absolute", inset: 0, padding: 30 }}><h3>Nothing touched yet</h3>Run a session and watch files light up here.</div>
        )}
        {tip && (
          <div className="tip" style={{ left: tip.x, top: tip.y }}>
            <div>{tip.f.path}</div>
            <div className="mute">{tip.f.edits} edits · {tip.f.writes} writes · {tip.f.reads} reads</div>
          </div>
        )}
      </div>
    </div>
  );
}
