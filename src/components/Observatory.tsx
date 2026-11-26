// Build observatory: every file an agent touched becomes a 5x5 dot-matrix glyph.
// More touches light more dots (spiralling out from the centre), colour is the
// dominant action (lime edit, orange write/new, periwinkle read-only), and a
// glyph glows for a few seconds after it's touched, so the repo visibly grows.
import { useEffect, useRef, useState } from "react";
import { api, on, type FileStat, type Session } from "../api";

const SPIRAL = (() => {
  // indexes of a 5x5 grid ordered from the centre outwards
  const cells: [number, number, number][] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) cells.push([x, y, Math.hypot(x - 2, y - 2) + Math.atan2(y - 2, x - 2) / 20]);
  return cells.sort((a, b) => a[2] - b[2]).map(([x, y]) => [x, y] as const);
})();

const COLORS = { edit: "#c6ff3d", write: "#ff8a3d", read: "#8f9cff" };

interface Glyph {
  f: FileStat;
  x: number;
  y: number;
  size: number;
}

export function Observatory({
  sessions,
  sessionId,
  compact,
}: {
  sessions?: Session[];
  sessionId?: string;
  compact?: boolean;
}) {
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

  // layout + draw loop
  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    let raf = 0;
    const dot = compact ? 2 : 6;
    const gap = compact ? 2 : 3;
    const glyph = 5 * dot + 4 * gap;
    const pad = compact ? 5 : 14;
    const cell = compact ? glyph + pad : 104; // full view leaves room for a file name
    const cellH = compact ? cell : glyph + 34;

    const layout = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.current!.clientWidth;
      const groups = new Map<string, FileStat[]>();
      for (const f of stats) {
        const parts = f.path.split("/").filter(Boolean);
        const key = parts.length > 1 ? parts[0] : "root";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(f);
      }
      const gl: Glyph[] = [];
      const lb: { text: string; x: number; y: number }[] = [];
      const left = compact ? 0 : 24;
      const top = compact ? 4 : 86;
      let x = left;
      let y = top;
      let rowH = 0;
      const labelH = compact ? 18 : 26;
      for (const [name, files] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
        const cols = Math.max(compact ? 2 : 1, Math.min(compact ? 8 : 6, Math.ceil(Math.sqrt(files.length * (compact ? 1.6 : 1)))));
        const rows = Math.ceil(files.length / cols);
        const gw = cols * cell;
        const gh = rows * cellH + labelH;
        if (x + gw > w - left && x > left) {
          x = left;
          y += rowH + (compact ? 10 : 22);
          rowH = 0;
        }
        lb.push({ text: `${name}  ${files.length}`, x, y: y + 10 });
        files.forEach((f, i) => {
          gl.push({ f, x: x + (i % cols) * cell, y: y + labelH + 4 + Math.floor(i / cols) * cellH, size: glyph });
        });
        x += gw + (compact ? 14 : 30);
        rowH = Math.max(rowH, gh);
      }
      const h = compact ? Math.max(60, y + rowH + 6) : Math.max(wrap.current!.clientHeight, y + rowH + 60);
      c.width = w * dpr;
      c.height = h * dpr;
      c.style.height = `${h}px`;
      if (compact) c.style.position = "relative";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      glyphs.current = gl;
      labels.current = lb;
    };

    const draw = () => {
      const now = performance.now();
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.font = `${compact ? 9 : 11}px "JetBrains Mono", monospace`;
      ctx.fillStyle = compact ? "#55554f" : "#8d8c88";
      for (const l of labels.current) ctx.fillText(l.text.toUpperCase(), l.x, l.y);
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
            ctx.globalAlpha = 0.55 + 0.45 * (1 - i / 25);
            ctx.shadowColor = color;
            ctx.shadowBlur = glow * 14 + (compact ? 0 : 3);
          } else {
            ctx.fillStyle = "#ffffff";
            ctx.globalAlpha = 0.06;
            ctx.shadowBlur = 0;
          }
          ctx.fillRect(px, py, dot, dot);
        }
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
        if (!compact) {
          const name = f.path.split("/").pop() ?? f.path;
          ctx.fillStyle = glow > 0 ? color : "#8d8c88";
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText(name.length > 14 ? name.slice(0, 13) + "…" : name, g.x, g.y + g.size + 16);
          ctx.fillStyle = "#55554f";
          ctx.fillText(`${total}×`, g.x + g.size + 8, g.y + 10);
        }
      }
      if (anyPulse) raf = requestAnimationFrame(draw);
    };

    layout();
    draw();
    const ro = new ResizeObserver(() => {
      layout();
      draw();
    });
    ro.observe(wrap.current!);
    const kick = setInterval(() => {
      cancelAnimationFrame(raf);
      draw();
    }, 1000);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      clearInterval(kick);
    };
  }, [stats, compact]);

  const onMove = (e: React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const g = glyphs.current.find((g) => x >= g.x - 2 && x <= g.x + g.size + 2 && y >= g.y - 2 && y <= g.y + g.size + 2);
    setTip(g ? { x: x + 14, y: y + 10, f: g.f } : null);
  };

  return (
    <div
      className="obs"
      ref={wrap}
      style={compact ? { height: "auto", overflow: "visible" } : { overflowY: "auto" }}
      onMouseMove={onMove}
      onMouseLeave={() => setTip(null)}
    >
      {!compact && (
        <div className="title">
          <div className="caps">Build observatory</div>
          <h3>{stats.length} files touched</h3>
        </div>
      )}
      {!compact && sessions && (
        <div className="scope">
          <select className="input" value={scope ?? ""} onChange={(e) => setScope(e.target.value || null)}>
            <option value="">All sessions</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title.slice(0, 50)}
              </option>
            ))}
          </select>
        </div>
      )}
      <canvas ref={canvas} />
      {!stats.length && !compact && (
        <div className="empty" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
          <div>
            <h3>Nothing touched yet</h3>
            <div className="mono">Run a session and watch files light up here.</div>
          </div>
        </div>
      )}
      {!stats.length && compact && <div className="mono faint">No files yet</div>}
      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }}>
          <div style={{ color: "#ecebe6" }}>{tip.f.path}</div>
          <div className="mute">
            {tip.f.edits} edit · {tip.f.writes} write · {tip.f.reads} read
          </div>
        </div>
      )}
      {!compact && (
        <div className="legend">
          <span><i style={{ background: COLORS.edit }} />edited</span>
          <span><i style={{ background: COLORS.write }} />written</span>
          <span><i style={{ background: COLORS.read }} />read only</span>
          <span>more dots = more touches</span>
        </div>
      )}
    </div>
  );
}
