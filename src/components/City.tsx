// The City: a low-poly model town on a desk cutting mat. Every project folder is
// a lot with a paper-craft building that rises as runs edit and write files.
// Live runs put a crane on the roof and agents at the door (coloured by agent or
// model), and each tool call sends a builder up the wall for a few seconds. It is
// drawn only from events VZN already records, so it costs no tokens.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { api, on, fmt, type CityStat, type Project, type Session } from "../api";
import { Icon } from "./Icon";
import { agentColor } from "./Composer";
import { Popover, Switch } from "./ui";
import { CityScene, hash, type Label, type Mat, type Sky as Sky3 } from "./city3d";

type Sky = "auto" | Sky3;
interface Prefs { sky: Sky; mat: Mat; speed: number; labels: boolean; costs: boolean; order: "recent" | "size" | "name"; crowd: boolean; weather: boolean }
const DEF: Prefs = { sky: "auto", mat: "green", speed: 1, labels: true, costs: false, order: "recent", crowd: true, weather: true };
const load = (): Prefs => {
  try {
    const p = { ...DEF, ...JSON.parse(localStorage.getItem("vzn.city") ?? "{}") };
    if (!["green", "blue", "black"].includes(p.mat)) p.mat = "green";
    return p;
  } catch { return DEF; }
};
const MODEL_COL = (m?: string | null) => (/opus/i.test(m ?? "") ? "#bf5af2" : /sonnet/i.test(m ?? "") ? "#0a84ff" : /haiku/i.test(m ?? "") ? "#30d158" : /fable/i.test(m ?? "") ? "#ff375f" : "#d0d0d8");

function skyFor(p: Prefs, now: Date): Sky3 {
  if (p.sky !== "auto") return p.sky;
  const h = now.getHours() + now.getMinutes() / 60;
  return h >= 7 && h < 17.5 ? "day" : (h >= 17.5 && h < 19.5) || (h >= 5.5 && h < 7) ? "dusk" : "night";
}

interface Bld { cwd: string; name: string; color: string; stat: CityStat }

export function CityView({ sessions, projects, onOpen }: { sessions: Session[]; projects: Project[]; onOpen: (id: string) => void }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const [stats, setStats] = useState<CityStat[]>([]);
  const [hover, setHover] = useState<{ b: Bld; x: number; y: number } | null>(null);
  const [pick, setPick] = useState<Bld | null>(null);
  const [failed, setFailed] = useState(false);
  const [crash, setCrash] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const labelBox = useRef<HTMLDivElement>(null);
  const city = useRef<CityScene | null>(null);
  const blds = useRef(new Map<string, Bld>());
  const sessRef = useRef(sessions);
  const prefsRef = useRef(prefs);
  sessRef.current = sessions;
  prefsRef.current = prefs;
  // Never let a 3D bug take down the whole app: show it in the City instead.
  const safe = (f: () => void) => { try { f(); } catch (e: any) { console.error(e); setCrash(String(e?.stack ?? e)); } };
  const set = (p: Partial<Prefs>) => setPrefs((o) => { const n = { ...o, ...p }; try { localStorage.setItem("vzn.city", JSON.stringify(n)); } catch {} return n; });

  // Create the 3D scene once.
  useEffect(() => {
    if (!host.current) return;
    let sc: CityScene;
    try { sc = new CityScene(host.current); } catch (e) { console.error(e); setFailed(true); setCrash(String((e as any)?.stack ?? e)); return; }
    sc.onError = setCrash;
    city.current = sc;
    const els = new Map<string, HTMLDivElement>();
    sc.onLabels = (ls: Label[]) => {
      const box = labelBox.current; if (!box) return;
      const p = prefsRef.current;
      const live = new Set<string>();
      for (const l of ls) {
        if (!p.labels || !l.visible) continue;
        live.add(l.key);
        let el = els.get(l.key);
        if (!el) { el = document.createElement("div"); el.className = `city-lbl ${l.kind}`; box.appendChild(el); els.set(l.key, el); }
        const b = l.kind === "bld" ? blds.current.get(l.key) : null;
        const txt = l.kind === "bld" ? (l.text.length > 20 ? l.text.slice(0, 19) + "…" : l.text) + (p.costs && b?.stat.cost ? ` · ${fmt.usd(b.stat.cost)}` : "") : l.text;
        if (el.textContent !== txt) el.textContent = txt;
        if (l.kind === "tool" && l.color) el.style.borderColor = l.color;
        el.style.transform = `translate(${Math.round(l.x)}px, ${Math.round(l.y)}px) translate(-50%, -100%)`;
      }
      for (const [k, el] of els) if (!live.has(k)) { el.remove(); els.delete(k); }
    };
    const ro = new ResizeObserver(() => sc.resize());
    ro.observe(host.current);
    return () => { ro.disconnect(); sc.dispose(); city.current = null; els.forEach((e) => e.remove()); };
  }, []);

  // Sky, mat and toggles; auto sky re-checks every minute.
  useEffect(() => {
    const apply = () => safe(() => city.current?.setOpts({ sky: skyFor(prefs, new Date()), mat: prefs.mat, speed: prefs.speed, crowd: prefs.crowd, weather: prefs.weather }));
    apply();
    const t = setInterval(apply, 60000);
    return () => clearInterval(t);
  }, [prefs]);

  // Live data from the runs.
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
        if (/Edit|Write/.test(p.name)) city.current?.bump(s.cwd, 0.35); // rises a little with each change
        const label = p.name.startsWith("mcp__") ? p.name.split("__").pop() : p.name;
        city.current?.addBuilder(s.cwd, p.name, label);
      }),
      on.touch((t) => {
        const s = sessRef.current.find((x) => x.id === t.session_id);
        if (s) city.current?.flash(s.cwd);
      }),
    ];
    return () => { clearInterval(t); subs.forEach((s) => s.then((u) => u())); };
  }, []);

  // Lay out the town whenever the numbers change.
  useEffect(() => {
    const list = [...stats];
    if (prefs.order === "size") list.sort((a, b) => b.edits + b.writes - (a.edits + a.writes));
    else if (prefs.order === "name") list.sort((a, b) => fmt.base(a.cwd).localeCompare(fmt.base(b.cwd)));
    else list.sort((a, b) => b.last - a.last);
    const map = new Map<string, Bld>();
    const inputs = list.map((st) => {
      const proj = projects.find((p) => p.id === st.project_id || p.cwd === st.cwd);
      const b: Bld = { cwd: st.cwd, name: proj?.name ?? fmt.base(st.cwd) ?? "~", color: proj?.color || "", stat: st };
      map.set(st.cwd, b);
      const floors = Math.min(48, 2 + Math.round(Math.sqrt(st.edits + st.writes) * 1.6 + st.files / 5 + st.runs / 3));
      return { ...b, floors };
    });
    blds.current = map;
    safe(() => city.current?.setBuildings(inputs));
  }, [stats, prefs.order, projects]);

  useEffect(() => {
    safe(() => city.current?.setLive(sessions.filter((s) => s.status === "running").map((s) => ({
      id: s.id, cwd: s.cwd, boss: s.kind === "orchestrator",
      color: s.agent ? agentColor(["red", "orange", "yellow", "green", "blue", "purple", "pink", "cyan"][hash(s.agent) % 8]) : MODEL_COL(s.model),
    }))));
  }, [sessions]);

  const hit = (ev: { clientX: number; clientY: number }) => {
    const cwd = city.current?.pick(ev.clientX, ev.clientY);
    const b = cwd ? blds.current.get(cwd) : null;
    if (!b || !wrap.current) return null;
    const r = wrap.current.getBoundingClientRect();
    return { b, x: ev.clientX - r.left, y: ev.clientY - r.top };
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
              <div className="menu-label">Cutting mat</div>
              <div className="menu-row seg">
                {(["green", "blue", "black"] as Mat[]).map((s) => <button key={s} className={prefs.mat === s ? "on" : ""} onClick={() => set({ mat: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}
              </div>
              <div className="menu-label">Speed {prefs.speed.toFixed(1)}×</div>
              <div className="menu-row"><input type="range" min={0.25} max={3} step={0.25} value={prefs.speed} onChange={(e) => set({ speed: Number(e.target.value) })} style={{ width: "100%" }} /></div>
              <div className="menu-label">Order</div>
              <div className="menu-row seg">
                {(["recent", "size", "name"] as const).map((s) => <button key={s} className={prefs.order === s ? "on" : ""} onClick={() => set({ order: s })}>{s[0].toUpperCase() + s.slice(1)}</button>)}
              </div>
              <label className="menu-item"><div>Labels and tool names</div><Switch on={prefs.labels} onChange={(v) => set({ labels: v })} /></label>
              <label className="menu-item"><div>Costs on labels</div><Switch on={prefs.costs} onChange={(v) => set({ costs: v })} /></label>
              <label className="menu-item"><div>Traffic on the roads</div><Switch on={prefs.crowd} onChange={(v) => set({ crowd: v })} /></label>
              <label className="menu-item"><div>Clouds</div><Switch on={prefs.weather} onChange={(v) => set({ weather: v })} /></label>
            </div>
          </Popover>
        </div>
      </div>
      <div
        className="city-stage"
        ref={wrap}
        onMouseMove={(e) => { if (e.buttons) return; const h = hit(e); setHover(h); (e.currentTarget as HTMLElement).style.cursor = h ? "pointer" : "grab"; }}
        onMouseLeave={() => setHover(null)}
        onMouseDown={(e) => {
          const x0 = e.clientX, y0 = e.clientY;
          const up = (ev: MouseEvent) => {
            window.removeEventListener("mouseup", up);
            if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) { const h = hit(ev); setPick(h?.b ?? null); }
          };
          window.addEventListener("mouseup", up);
        }}
      >
        <div ref={host} className="city-gl" />
        <div ref={labelBox} className="city-labels" />
        {failed && <div className="city-empty">3D view needs WebGL, which isn't available here.</div>}
        {crash && <div className="city-empty city-crash sel">The 3D view hit an error. Send me this:<pre>{crash.slice(0, 1200)}</pre></div>}
        {!failed && !stats.length && <div className="city-empty">No buildings yet. Start a run and the first one goes up on the mat.</div>}
        <div className="city-hint">Drag to orbit · right-drag to pan · scroll to zoom · <button className="btn sm ghost" onClick={() => city.current?.fit()}>Reset view</button></div>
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
