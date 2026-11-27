// The City: every project folder is a building that rises as runs edit and write
// files. Live runs are characters at the door (coloured by agent or model), and
// each tool call sends a builder up the scaffold for a few seconds. It is drawn
// only from events VZN already records, so it costs no tokens.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { api, on, fmt, type CityStat, type Project, type Session } from "../api";
import { Icon } from "./Icon";
import { agentColor } from "./Composer";
import { Popover, Switch } from "./ui";

type Sky = "auto" | "day" | "dusk" | "night";
type Style = "pixel" | "neon" | "blueprint";
interface Prefs { sky: Sky; style: Style; speed: number; labels: boolean; costs: boolean; order: "recent" | "size" | "name"; crowd: boolean; weather: boolean }
const DEF: Prefs = { sky: "auto", style: "pixel", speed: 1, labels: true, costs: false, order: "recent", crowd: true, weather: true };
const load = (): Prefs => { try { return { ...DEF, ...JSON.parse(localStorage.getItem("vzn.city") ?? "{}") }; } catch { return DEF; } };

let U = 4; // one "pixel" of the art, in canvas px (shrinks so the tallest tower and its crane fit)
const FLOOR = 4; // floor height in art pixels
const TOOL_HAT: Record<string, string> = { Edit: "#ffd60a", Write: "#ffd60a", MultiEdit: "#ffd60a", NotebookEdit: "#ffd60a", Bash: "#ff9f0a", Read: "#64d2ff", Grep: "#64d2ff", Glob: "#64d2ff", WebFetch: "#5ee6c8", WebSearch: "#5ee6c8", Agent: "#bf5af2", Task: "#bf5af2" };
const hat = (t: string) => TOOL_HAT[t] ?? (t.startsWith("mcp__") ? "#bf5af2" : "#d0d0d8");
const MODEL_COL = (m?: string | null) => (/opus/i.test(m ?? "") ? "#bf5af2" : /sonnet/i.test(m ?? "") ? "#0a84ff" : /haiku/i.test(m ?? "") ? "#30d158" : /fable/i.test(m ?? "") ? "#ff375f" : "#d0d0d8");

interface Bld { cwd: string; name: string; color: string; stat: CityStat; target: number; shown: number; cols: number; x: number; w: number; flash: Map<number, number> }
interface Builder { cwd: string; tool: string; born: number; floor: number; side: number; label: string }

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
function rnd(seed: number) { return () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909)) >>> 0) / 4294967296; }

function skyFor(p: Prefs, now: Date): "day" | "dusk" | "night" {
  if (p.sky !== "auto") return p.sky;
  const h = now.getHours() + now.getMinutes() / 60;
  return h >= 7 && h < 17.5 ? "day" : (h >= 17.5 && h < 19.5) || (h >= 5.5 && h < 7) ? "dusk" : "night";
}
const SKIES = {
  pixel: { day: ["#7ec8ff", "#cfeaff"], dusk: ["#3b2a6b", "#ff8a5c"], night: ["#060814", "#1a1f45"] },
  neon: { day: ["#1a0b2e", "#3d1a5c"], dusk: ["#12052a", "#ff2e88"], night: ["#05010f", "#1b0738"] },
  blueprint: { day: ["#0d3b66", "#145c9e"], dusk: ["#0b3158", "#11528c"], night: ["#082440", "#0d3b66"] },
};

export function CityView({ sessions, projects, onOpen }: { sessions: Session[]; projects: Project[]; onOpen: (id: string) => void }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const [stats, setStats] = useState<CityStat[]>([]);
  const [hover, setHover] = useState<{ b: Bld; x: number; y: number } | null>(null);
  const [pick, setPick] = useState<Bld | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const blds = useRef(new Map<string, Bld>());
  const builders = useRef<Builder[]>([]);
  const pan = useRef(0);
  const prefsRef = useRef(prefs);
  const sessRef = useRef(sessions);
  sessRef.current = sessions;
  prefsRef.current = prefs;
  const set = (p: Partial<Prefs>) => setPrefs((o) => { const n = { ...o, ...p }; try { localStorage.setItem("vzn.city", JSON.stringify(n)); } catch {} return n; });

  useEffect(() => {
    const refresh = () => api.cityStats().then(setStats).catch(() => {});
    refresh();
    const t = setInterval(refresh, 8000);
    const subs = [
      on.event((e) => {
        const p: any = e.payload;
        if (p.kind !== "tool_use") return;
        const s = sessRef.current.find((x) => x.id === e.session_id);
        if (!s) return;
        const b = blds.current.get(s.cwd);
        if (b && /Edit|Write/.test(p.name)) b.target += 0.35; // rises a little with each change
        const label = p.name.startsWith("mcp__") ? p.name.split("__").pop() : p.name;
        builders.current.push({ cwd: s.cwd, tool: p.name, born: performance.now(), floor: Math.random(), side: Math.random() < 0.5 ? -1 : 1, label });
        if (builders.current.length > 60) builders.current.shift();
      }),
      on.touch((t) => {
        const s = sessRef.current.find((x) => x.id === t.session_id);
        const b = s && blds.current.get(s.cwd);
        if (b) b.flash.set(hash(t.path) % 997, performance.now());
      }),
    ];
    return () => { clearInterval(t); subs.forEach((s) => s.then((u) => u())); };
  }, []);

  // Lay out buildings whenever the numbers change.
  useEffect(() => {
    const list = [...stats];
    if (prefs.order === "size") list.sort((a, b) => b.edits + b.writes - (a.edits + a.writes));
    else if (prefs.order === "name") list.sort((a, b) => fmt.base(a.cwd).localeCompare(fmt.base(b.cwd)));
    else list.sort((a, b) => b.last - a.last);
    const map = blds.current;
    let x = 10;
    const keep = new Set<string>();
    for (const st of list) {
      const proj = projects.find((p) => p.id === st.project_id || p.cwd === st.cwd);
      const target = Math.min(48, 2 + Math.round(Math.sqrt(st.edits + st.writes) * 1.6 + st.files / 5 + st.runs / 3));
      const cols = Math.min(7, 3 + Math.floor(Math.log2(1 + st.runs)));
      const w = cols * 4 + 4;
      const old = map.get(st.cwd);
      const b: Bld = old ?? { cwd: st.cwd, name: "", color: "", stat: st, target, shown: 1, cols, x, w, flash: new Map() };
      Object.assign(b, { name: proj?.name ?? fmt.base(st.cwd) ?? "~", color: proj?.color || "", stat: st, cols, x, w, target: Math.max(target, old ? Math.min(old.target, target + 2) : target) });
      map.set(st.cwd, b);
      keep.add(st.cwd);
      x += w + 10;
    }
    for (const k of [...map.keys()]) if (!keep.has(k)) map.delete(k);
  }, [stats, prefs.order, projects]);

  // The animation loop.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let t = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current, box = wrap.current;
      if (!c || !box) return;
      const p = prefsRef.current;
      const dt = Math.min(0.05, (now - last) / 1000) * p.speed;
      last = now;
      t += dt;
      const dpr = window.devicePixelRatio || 1;
      const W = box.clientWidth, H = box.clientHeight;
      if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.imageSmoothingEnabled = false;
      const sky = skyFor(p, new Date());
      const style = p.style;
      const night = sky === "night" || style === "neon";
      const [s0, s1] = SKIES[style][sky];
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, s0); grad.addColorStop(1, s1);
      g.fillStyle = grad; g.fillRect(0, 0, W, H);

      // stars, sun/moon, clouds
      const r = rnd(42);
      if (night) for (let i = 0; i < 90; i++) { const sx = r() * W, sy = r() * H * 0.55; g.globalAlpha = 0.3 + 0.7 * Math.abs(Math.sin(t * 0.8 + i)); g.fillStyle = "#fff"; g.fillRect(Math.round(sx), Math.round(sy), 2, 2); }
      g.globalAlpha = 1;
      if (style === "pixel") {
        g.fillStyle = sky === "day" ? "#fff6c2" : sky === "dusk" ? "#ffcf7a" : "#e8ecff";
        const cx = W * 0.82, cy = sky === "dusk" ? H * 0.42 : H * 0.16;
        for (let yy = -5; yy <= 5; yy++) for (let xx = -5; xx <= 5; xx++) if (xx * xx + yy * yy <= 26) g.fillRect(cx + xx * U, cy + yy * U, U, U);
        if (p.weather) {
          g.fillStyle = sky === "night" ? "rgba(255,255,255,.08)" : "rgba(255,255,255,.75)";
          for (let i = 0; i < 5; i++) {
            const cw = 18 + (i % 3) * 8, cx2 = ((i * 260 + t * 8 * (1 + i * 0.2)) % (W + 300)) - 150, cy2 = 40 + i * 28;
            g.fillRect(cx2, cy2, cw * U, 3 * U); g.fillRect(cx2 + 3 * U, cy2 - 2 * U, (cw - 8) * U, 2 * U);
          }
        }
      }
      if (style === "blueprint") {
        g.strokeStyle = "rgba(255,255,255,.07)"; g.lineWidth = 1;
        for (let x = 0; x < W; x += 24) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
        for (let y = 0; y < H; y += 24) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
      }

      // far skyline silhouette
      const ground = H - 70;
      g.fillStyle = style === "pixel" ? (night ? "#121633" : sky === "dusk" ? "#4a3466" : "#9fc4e6") : style === "neon" ? "#160830" : "rgba(255,255,255,.06)";
      const fr = rnd(7);
      for (let x = -40; x < W + 40; x += 6 * U) { const h = (8 + fr() * 26) * U; g.fillRect(x - (pan.current * 0.3) % (6 * U), ground - h, 6 * U, h); }

      // ground and street
      g.fillStyle = style === "pixel" ? (night ? "#1b1d2a" : "#3a3d4a") : style === "neon" ? "#0b0418" : "#0a2c50";
      g.fillRect(0, ground, W, H - ground);
      g.fillStyle = style === "neon" ? "#ff2e88" : style === "blueprint" ? "rgba(255,255,255,.5)" : "#565a6b";
      g.fillRect(0, ground, W, U);
      g.fillStyle = style === "pixel" ? "#e8c547" : style === "neon" ? "#21e6ff" : "rgba(255,255,255,.35)";
      for (let x = -((t * 40) % 40); x < W; x += 40) g.fillRect(x, ground + 34, 18, 3);

      // buildings
      const list = [...blds.current.values()];
      const later: (() => void)[] = [];
      const tallest = list.reduce((m, b) => Math.max(m, b.shown), 4);
      const wide = list.reduce((m, b) => Math.max(m, b.x + b.w), 0) + 20;
      U = Math.max(1.5, Math.min(4, (ground - 150) / (tallest * FLOOR + 18), (W - 40) / Math.max(1, wide) * 1.6));
      const total = list.reduce((m, b) => Math.max(m, b.x + b.w), 0) * U + 20;
      const maxPan = Math.max(0, total - W + 40);
      pan.current = Math.max(0, Math.min(maxPan, pan.current));
      const off = total < W ? (W - total) / 2 : -pan.current;
      const sess = sessRef.current;
      const nowMs = performance.now();
      builders.current = builders.current.filter((b) => nowMs - b.born < 6000 / Math.max(0.25, p.speed));
      for (const b of list) {
        b.shown += (b.target - b.shown) * Math.min(1, dt * 1.5);
        const floors = Math.max(1, b.shown);
        const bx = Math.round(off + b.x * U), bw = b.w * U, bh = Math.round(floors * FLOOR * U);
        const by = ground - bh;
        const live = sess.filter((s) => s.cwd === b.cwd && s.status === "running");
        const h = hash(b.cwd);
        const body = style === "pixel" ? ["#5b6b8c", "#7a5c8c", "#4e7d7a", "#8c6b5b", "#5b7a8c", "#6c6c80"][h % 6] : style === "neon" ? "#120626" : "rgba(255,255,255,.05)";
        g.fillStyle = body; g.fillRect(bx, by, bw, bh);
        if (style !== "pixel") { g.strokeStyle = style === "neon" ? (b.color || "#ff2e88") : "rgba(255,255,255,.75)"; g.lineWidth = 2; g.strokeRect(bx + 1, by + 1, bw - 2, bh - 2); }
        else { g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(bx + bw - U * 2, by, U * 2, bh); g.fillStyle = b.color || "rgba(255,255,255,.25)"; g.fillRect(bx, by, bw, U); }
        // windows: lit by files touched; recent touches flash
        const wr = rnd(h);
        const lit = Math.min(1, 0.15 + b.stat.files / 60 + (night ? 0.25 : 0));
        for (let f = 0; f < Math.floor(floors); f++) for (let col = 0; col < b.cols; col++) {
          const wx = bx + (2 + col * 4) * U, wy = ground - (f + 1) * FLOOR * U + U;
          const on = wr() < lit;
          const fl = b.flash.get(((f * 7 + col) * 13) % 997);
          const flashing = fl && nowMs - fl < 900;
          g.fillStyle = flashing ? "#fff" : on ? (style === "neon" ? (b.color || "#21e6ff") : style === "blueprint" ? "rgba(255,255,255,.6)" : night ? "#ffd86b" : "#cfe8ff") : style === "pixel" ? (night ? "#262b44" : "#3b4560") : "rgba(255,255,255,.08)";
          g.fillRect(wx, wy, 2 * U, 2 * U);
        }
        // random touch flash sprinkle
        for (const [k, ts] of b.flash) if (nowMs - ts > 1200) b.flash.delete(k);
        // door
        g.fillStyle = style === "pixel" ? "#2a2230" : "rgba(255,255,255,.2)";
        g.fillRect(bx + bw / 2 - U * 1.5, ground - U * 4, U * 3, U * 4);

        // construction: scaffold + crane while live
        if (live.length) {
          g.fillStyle = "#c98b2b";
          for (let y = ground; y > by - 2 * U; y -= FLOOR * U) { g.fillRect(bx - 3 * U, y - U / 2, U * 2, U / 2); g.fillRect(bx + bw + U, y - U / 2, U * 2, U / 2); }
          g.fillRect(bx - 3 * U, by - 2 * U, U / 2, ground - by + 2 * U); g.fillRect(bx + bw + 3 * U, by - 2 * U, U / 2, ground - by + 2 * U);
          // crane
          const mastX = bx + bw - 3 * U, top = by - 14 * U;
          g.fillStyle = "#ffcc00";
          g.fillRect(mastX, top, U, 14 * U);
          const swing = Math.sin(t * 0.6 + h) * 0.5;
          const arm = 16 * U;
          g.fillRect(mastX - arm * 0.3, top, arm * 1.2, U);
          const hookX = mastX + arm * (0.35 + swing * 0.4);
          g.fillStyle = "#888"; g.fillRect(hookX, top + U, 1, 6 * U + Math.sin(t * 1.3 + h) * 2 * U);
          g.fillStyle = "#b8572e"; g.fillRect(hookX - U, top + 7 * U + Math.sin(t * 1.3 + h) * 2 * U, 3 * U, 2 * U);
          // warning light
          if (Math.sin(t * 4) > 0) { g.fillStyle = "#ff3b30"; g.fillRect(mastX, top - U, U, U); }
        }

        // builders for recent tool calls
        const mine = builders.current.filter((x) => x.cwd === b.cwd);
        mine.forEach((bd, i) => {
          const age = (nowMs - bd.born) / 1000;
          const side = bd.side;
          const fx = side < 0 ? bx - 3 * U : bx + bw + U;
          const climb = Math.min(1, age / 1.2);
          const fy = ground - (bd.floor * (bh - 4 * U)) * climb;
          drawPerson(g, fx, fy, hat(bd.tool), "#e6b48a", t * 8 + i, true);
          if (p.labels && age < 3) later.push(() => {
            g.font = "600 10px ui-monospace, monospace";
            const tw = g.measureText(bd.label).width + 8;
            const lx = side < 0 ? fx - tw - 2 : fx + 3 * U;
            g.fillStyle = "rgba(0,0,0,.65)"; g.fillRect(lx, fy - 6 * U, tw, 14);
            g.fillStyle = hat(bd.tool); g.fillText(bd.label, lx + 4, fy - 6 * U + 10);
          });
          // sparks
          if (/Edit|Write|Bash/.test(bd.tool) && Math.sin(age * 20) > 0.4) { g.fillStyle = "#fff3a0"; g.fillRect(fx + side * -2 * U, fy - 5 * U, U / 2, U / 2); g.fillRect(fx + side * -3 * U, fy - 6 * U, U / 2, U / 2); }
        });

        // agents (live runs) at the door, walking a little
        live.forEach((s, i) => {
          const wx = bx + bw / 2 + (i - (live.length - 1) / 2) * 5 * U + Math.sin(t * 1.2 + i * 2) * 3 * U;
          const col = s.agent ? agentColor(["red", "orange", "yellow", "green", "blue", "purple", "pink", "cyan"][hash(s.agent) % 8]) : MODEL_COL(s.model);
          drawPerson(g, wx, ground, col, "#f0c9a0", t * 6 + i, false, s.kind === "orchestrator");
        });
        // the idle crowd: one stroller per finished run (capped), if you like a busy street
        if (p.crowd) {
          const n = Math.min(3, Math.floor(Math.log2(1 + b.stat.runs)));
          for (let i = 0; i < n; i++) {
            const span = bw + 8 * U;
            const ph = ((t * 10 * (0.6 + ((h >> i) % 5) / 10) + i * 37 + (h % 100)) % (span * 2));
            const px = bx - 4 * U + (ph < span ? ph : span * 2 - ph);
            drawPerson(g, px, ground + 18, ["#8e8e93", "#a2845e", "#6c7a89"][i % 3], "#e0b896", t * 5 + i, false);
          }
        }

        // label
        if (p.labels) {
          g.font = "600 11px ui-sans-serif, system-ui, -apple-system";
          g.textAlign = "center";
          g.fillStyle = style === "pixel" && !night ? "#fff" : "#e8e8f0";
          g.fillText(b.name.length > 18 ? b.name.slice(0, 17) + "…" : b.name, bx + bw / 2, ground + 56);
          if (p.costs && b.stat.cost) { g.fillStyle = "rgba(255,255,255,.55)"; g.fillText(fmt.usd(b.stat.cost), bx + bw / 2, by - (live.length ? 18 * U : 8)); }
          g.textAlign = "left";
        }
      }
      later.forEach((f) => f());
      if (!list.length) {
        g.font = "500 14px system-ui"; g.fillStyle = "rgba(255,255,255,.7)"; g.textAlign = "center";
        g.fillText("No buildings yet. Start a run and the first one goes up.", W / 2, ground - 40); g.textAlign = "left";
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const hit = (ev: React.MouseEvent) => {
    const c = canvas.current!, rect = c.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const W = rect.width, H = rect.height, ground = H - 70;
    const list = [...blds.current.values()];
    const total = list.reduce((m, b) => Math.max(m, b.x + b.w), 0) * U + 20;
    const off = total < W ? (W - total) / 2 : -pan.current;
    for (const b of list) {
      const bx = off + b.x * U, bw = b.w * U, bh = Math.max(1, b.shown) * FLOOR * U;
      if (x >= bx - 4 * U && x <= bx + bw + 4 * U && y >= ground - bh - 16 * U && y <= ground + 60) return { b, x, y };
    }
    return null;
  };

  const runsFor = (cwd: string) => sessions.filter((s) => s.cwd === cwd).slice(0, 8);
  const totals = useMemo(() => ({
    floors: stats.reduce((a, s) => a + s.edits + s.writes, 0),
    live: sessions.filter((s) => s.status === "running").length,
  }), [stats, sessions]);

  return (
    <div className="city">
      <div className="city-bar">
        <b><Icon name="city" size={14} /> City</b>
        <span className="mute">{stats.length} buildings · {totals.floors} edits and writes · {totals.live} live</span>
        <span className="pill" title="Drawn only from what your runs already record">0 tokens</span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <div className="seg">
            {(["auto", "day", "dusk", "night"] as Sky[]).map((s) => <button key={s} className={prefs.sky === s ? "on" : ""} onClick={() => set({ sky: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}
          </div>
          <Popover
            width={260}
            place="down"
            trigger={(o, tg) => <button className={`btn sm ${o ? "on" : ""}`} onClick={tg}><Icon name="palette" size={13} /> Customise</button>}
          >
            <div className="menu">
              <div className="menu-label">Style</div>
              <div className="menu-row seg">
                {(["pixel", "neon", "blueprint"] as Style[]).map((s) => <button key={s} className={prefs.style === s ? "on" : ""} onClick={() => set({ style: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}
              </div>
              <div className="menu-label">Speed {prefs.speed.toFixed(1)}×</div>
              <div className="menu-row"><input type="range" min={0.25} max={3} step={0.25} value={prefs.speed} onChange={(e) => set({ speed: Number(e.target.value) })} style={{ width: "100%" }} /></div>
              <div className="menu-label">Order</div>
              <div className="menu-row seg">
                {(["recent", "size", "name"] as const).map((s) => <button key={s} className={prefs.order === s ? "on" : ""} onClick={() => set({ order: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}
              </div>
              <label className="menu-item"><div>Labels and tool names</div><Switch on={prefs.labels} onChange={(v) => set({ labels: v })} /></label>
              <label className="menu-item"><div>Costs above roofs</div><Switch on={prefs.costs} onChange={(v) => set({ costs: v })} /></label>
              <label className="menu-item"><div>People on the street</div><Switch on={prefs.crowd} onChange={(v) => set({ crowd: v })} /></label>
              <label className="menu-item"><div>Clouds</div><Switch on={prefs.weather} onChange={(v) => set({ weather: v })} /></label>
            </div>
          </Popover>
        </div>
      </div>
      <div
        className="city-stage"
        ref={wrap}
        onWheel={(e) => { pan.current += e.deltaX || e.deltaY; }}
        onMouseMove={(e) => { const h = hit(e); setHover(h); (e.currentTarget as HTMLElement).style.cursor = h ? "pointer" : "grab"; }}
        onMouseLeave={() => setHover(null)}
        onMouseDown={(e) => {
          const x0 = e.clientX, p0 = pan.current;
          let moved = false;
          const mv = (ev: MouseEvent) => { if (Math.abs(ev.clientX - x0) > 3) moved = true; pan.current = p0 - (ev.clientX - x0); };
          const up = (ev: MouseEvent) => {
            window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up);
            if (!moved) { const h = hit(ev as any); setPick(h?.b ?? null); }
          };
          window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
        }}
      >
        <canvas ref={canvas} />
        {hover && !pick && (
          <div className="city-tip" style={{ left: hover.x + 14, top: hover.y - 10 }}>
            <b>{hover.b.name}</b>
            <span>{hover.b.stat.runs} runs · {hover.b.stat.edits + hover.b.stat.writes} changes · {hover.b.stat.files} files{hover.b.stat.running ? ` · ${hover.b.stat.running} live` : ""}</span>
          </div>
        )}
        {pick && (
          <motion.div className="city-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            <div className="city-card-h">
              <span className="proj-dot" style={{ background: pick.color || "var(--accent)" }} />
              <b>{pick.name}</b>
              <button className="icon-btn sm" style={{ marginLeft: "auto" }} onClick={() => setPick(null)}><Icon name="x" size={13} /></button>
            </div>
            <div className="mute mono" style={{ fontSize: 11 }}>{fmt.short(pick.cwd)}</div>
            <div className="kv" style={{ margin: "10px 0" }}>
              <div><span>Runs</span><b>{pick.stat.runs}</b></div>
              <div><span>Live</span><b>{pick.stat.running}</b></div>
              <div><span>Edits</span><b>{pick.stat.edits}</b></div>
              <div><span>New files</span><b>{pick.stat.writes}</b></div>
              <div><span>Files touched</span><b>{pick.stat.files}</b></div>
              <div><span>Tool calls</span><b>{pick.stat.tools}</b></div>
              <div><span>Cost</span><b>{fmt.usd(pick.stat.cost)}</b></div>
              <div><span>Last</span><b>{pick.stat.last ? fmt.ago(pick.stat.last) + " ago" : "—"}</b></div>
            </div>
            <div className="threads">
              {runsFor(pick.cwd).map((s) => (
                <button key={s.id} className="thread-row" onClick={() => onOpen(s.id)}>
                  <span className={`dot ${s.status}`} /><span className="t">{s.title}</span><span className="mute">{fmt.ago(s.updated_at)}</span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
        <div className="city-legend">
          <span><i style={{ background: "#ffd60a" }} />Edit, Write</span>
          <span><i style={{ background: "#ff9f0a" }} />Bash</span>
          <span><i style={{ background: "#64d2ff" }} />Read, search</span>
          <span><i style={{ background: "#5ee6c8" }} />Web</span>
          <span><i style={{ background: "#bf5af2" }} />Agents, MCP</span>
        </div>
      </div>
    </div>
  );
}

/** A tiny pixel person. `hat` doubles as hard-hat (builders) or shirt (agents). */
function drawPerson(g: CanvasRenderingContext2D, x: number, footY: number, color: string, skin: string, phase: number, builder: boolean, crown = false) {
  const u = U * 0.75;
  const X = Math.round(x), Y = Math.round(footY);
  const step = Math.sin(phase) > 0 ? 1 : 0;
  g.fillStyle = "#2b2b3a"; // legs
  g.fillRect(X - u, Y - 3 * u, u, 3 * u - step * u);
  g.fillRect(X + u * 0.2, Y - 3 * u, u, 3 * u - (1 - step) * u);
  g.fillStyle = builder ? "#ff7a1a" : color; // body (builders wear a vest)
  g.fillRect(X - 1.4 * u, Y - 6.5 * u, 3 * u, 3.6 * u);
  g.fillStyle = skin; // head
  g.fillRect(X - u, Y - 9 * u, 2.2 * u, 2.4 * u);
  if (builder) { g.fillStyle = color; g.fillRect(X - 1.4 * u, Y - 9.8 * u, 3 * u, u); }
  if (crown) { g.fillStyle = "#ffd60a"; g.fillRect(X - u, Y - 10.4 * u, 2.2 * u, 0.9 * u); g.fillRect(X - u, Y - 11 * u, 0.6 * u, 0.6 * u); g.fillRect(X + 0.6 * u, Y - 11 * u, 0.6 * u, 0.6 * u); }
  if (builder) { g.fillStyle = "#9a9aa8"; const sw = Math.sin(phase * 1.5) > 0 ? -1 : 0; g.fillRect(X + 1.6 * u, Y - (6 + sw) * u, 1.6 * u, 0.6 * u); }
}
