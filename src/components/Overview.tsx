import { useEffect, useMemo, useState } from "react";
import { api, fmt, type PlanLimits, type Session, type Totals } from "../api";
import { motion } from "motion/react";
import { Observatory } from "./Observatory";
import { SpendCard } from "./Charts";
import { Num, pageV, itemV } from "./ui";

const WEEKS = 26;
const HEAT = ["var(--card-2)", "#1c3a2c", "#21573d", "#2a8a5c", "#3ecf8e"];

export function Overview({
  sessions,
  totals,
  limits,
  onOpen,
}: {
  sessions: Session[];
  totals: Totals | null;
  limits: PlanLimits | null;
  onOpen: (id: string) => void;
}) {
  const [act, setAct] = useState<{ day: number; sessions: number; tools: number; files: number }[]>([]);
  const [metric, setMetric] = useState<"tools" | "sessions" | "files">("tools");

  useEffect(() => {
    api.activity(WEEKS * 7).then(setAct).catch(() => {});
  }, [sessions.length]);

  const tokIn = totals?.input_tokens ?? 0;
  const tokOut = totals?.output_tokens ?? 0;
  const tokCache = totals?.cache_read_tokens ?? 0;
  const tokAll = tokIn + tokOut + tokCache || 1;

  // Heatmap grid: columns are weeks, rows Mon..Sun, ending today.
  const heat = useMemo(() => {
    const byDay = new Map(act.map((a) => [a.day, a[metric]]));
    const today = Math.floor(Date.now() / 86400000);
    const dow = (new Date().getDay() + 6) % 7; // 0 = Monday
    const start = today - dow - (WEEKS - 1) * 7;
    const cells: { day: number; v: number }[] = [];
    for (let d = start; d < start + WEEKS * 7; d++) cells.push({ day: d, v: d > today ? -1 : byDay.get(d) ?? 0 });
    const max = Math.max(1, ...cells.map((c) => c.v));
    const active = cells.filter((c) => c.v > 0);
    let streak = 0;
    for (let d = today; byDay.get(d); d--) streak++;
    const best = active.reduce((a, c) => (c.v > a.v ? c : a), { day: today, v: 0 });
    return { cells, max, activeDays: active.length, streak, best };
  }, [act, metric]);

  const level = (v: number, max: number) => (v <= 0 ? 0 : Math.min(4, 1 + Math.floor((v / max) * 3.999)));

  const top = [...sessions].sort((a, b) => b.cost_usd - a.cost_usd).slice(0, 7);
  const topMax = Math.max(0.0001, ...top.map((s) => s.cost_usd));
  const pct = (v?: number) => (v == null ? "—" : `${Math.round(v * 100)}%`);

  return (
    <motion.div className="pad" variants={pageV} initial="hidden" animate="show">
      <motion.div className="tiles" variants={itemV}>
        <div className="tile on">
          <div className="l">Spend today</div>
          <div className="v"><Num value={totals?.cost_today_usd ?? 0} format={fmt.usd} /></div>
          <div className="c">{fmt.usd(totals?.cost_usd ?? 0)} all time</div>
        </div>
        <div className="tile">
          <div className="l">Tokens</div>
          <div className="v"><Num value={tokIn + tokOut} format={fmt.tok} /></div>
          <div className="meter">
            <i style={{ width: `${(tokIn / tokAll) * 100}%`, background: "var(--blue)" }} />
            <i style={{ width: `${(tokCache / tokAll) * 100}%`, background: "var(--violet)" }} />
            <i style={{ width: `${(tokOut / tokAll) * 100}%`, background: "#8e8e93" }} />
          </div>
          <div className="c">{fmt.tok(tokCache)} from cache</div>
        </div>
        <div className="tile">
          <div className="l">Runs</div>
          <div className="v"><Num value={totals?.sessions ?? 0} /></div>
          <div className="c">{totals?.running ? <span style={{ color: "var(--blue)" }}>{totals.running} running now</span> : "none running"}</div>
        </div>
        <div className="tile">
          <div className="l">Files touched</div>
          <div className="v"><Num value={totals?.files_touched ?? 0} /></div>
          <div className="c">{totals?.hook_events ?? 0} hooks · {totals?.otel_points ?? 0} OTel</div>
        </div>
        <div className="tile">
          <div className="l">Plan · 5 hour</div>
          <div className="v">{pct(limits?.five_hour)}</div>
          <div className="meter"><i style={{ width: pct(limits?.five_hour ?? 0), background: (limits?.five_hour ?? 0) > 0.8 ? "var(--amber)" : "var(--green)" }} /></div>
          <div className="c">{limits?.five_hour_resets ? `resets in ${fmt.until(limits.five_hour_resets)}` : "after first run"}</div>
        </div>
        <div className="tile">
          <div className="l">Plan · 7 day</div>
          <div className="v">{pct(limits?.seven_day)}</div>
          <div className="meter"><i style={{ width: pct(limits?.seven_day ?? 0), background: (limits?.seven_day ?? 0) > 0.8 ? "var(--amber)" : "var(--green)" }} /></div>
          <div className="c">{limits?.seven_day_resets ? `resets in ${fmt.until(limits.seven_day_resets)}` : "after first run"}</div>
        </div>
      </motion.div>

      <motion.div variants={itemV}><SpendCard sessions={sessions} /></motion.div>

      <motion.div variants={itemV} className="cols" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
        <div className="card">
          <div className="card-h">
            <div>
              <div className="sub" style={{ fontSize: 12.5 }}>Agent activity</div>
              <div style={{ fontSize: 22, fontWeight: 600, marginTop: 2 }}>
                {act.reduce((a, d) => a + d[metric], 0).toLocaleString()}{" "}
                <span className="sub" style={{ fontSize: 13, fontWeight: 400 }}>
                  {metric === "tools" ? "tool calls" : metric === "files" ? "file touches" : "runs"}
                </span>
              </div>
            </div>
            <div className="right">
              <div className="seg">
                {(["tools", "sessions", "files"] as const).map((m) => (
                  <button key={m} className={metric === m ? "on" : ""} onClick={() => setMetric(m)}>
                    {m === "tools" ? "Tools" : m === "sessions" ? "Runs" : "Files"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="card-b">
            <div className="heat-wrap">
              <div className="heat-days"><span>Mon</span><span /><span>Wed</span><span /><span>Fri</span><span /><span /></div>
              <div className="heat">
                {heat.cells.map((c, i) => (
                  <motion.i
                    initial={{ opacity: 0, scale: 0.4 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: Math.floor(i / 7) * 0.012, duration: 0.3 }}
                    key={c.day}
                    title={c.v >= 0 ? `${new Date(c.day * 86400000).toDateString()} · ${c.v}` : ""}
                    style={{ background: c.v < 0 ? "transparent" : HEAT[level(c.v, heat.max)] }}
                  />
                ))}
              </div>
            </div>
            <div className="heat-foot">
              <div><div className="l">Active days</div><div className="v">{heat.activeDays}</div></div>
              <div><div className="l">Busiest day</div><div className="v">{heat.best.v ? new Date(heat.best.day * 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—"}</div></div>
              <div><div className="l">Current streak</div><div className="v">{heat.streak} days</div></div>
              <div><div className="l">Avg / active day</div><div className="v">{heat.activeDays ? Math.round(act.reduce((a, d) => a + d[metric], 0) / heat.activeDays) : 0}</div></div>
            </div>
            <div className="heat-scale">Fewer {HEAT.map((h) => <i key={h} style={{ background: h }} />)} More</div>
          </div>
        </div>

        <div className="card">
          <div className="card-h">
            <h3>Top runs</h3>
            <span className="sub">by cost</span>
          </div>
          <div style={{ marginTop: 12 }}>
            <div className="step-h" style={{ cursor: "default", color: "var(--mute)", fontSize: 12.5, paddingTop: 6, paddingBottom: 6 }}>
              <span style={{ flex: 1 }}>Run</span>
              <span style={{ width: 70 }}>Engine</span>
              <span style={{ width: 70, textAlign: "right" }}>Cost</span>
              <span style={{ width: 110 }}>Share</span>
            </div>
            {top.map((s) => (
              <div key={s.id} className="step-h" style={{ borderTop: "1px solid var(--line)" }} onClick={() => onOpen(s.id)}>
                <span className={`dot ${s.status}`} />
                <span className="arg" style={{ color: "var(--text)" }}>{s.title}</span>
                <span style={{ width: 70 }}><span className={`tag ${s.engine === "codex" ? "blue" : ""}`}>{s.engine}</span></span>
                <span style={{ width: 70, textAlign: "right" }}>{fmt.usd(s.cost_usd)}</span>
                <span style={{ width: 110, display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="meter" style={{ flex: 1, margin: 0 }}>
                    <motion.i initial={{ width: 0 }} animate={{ width: `${(s.cost_usd / topMax) * 100}%` }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }} style={{ background: "var(--accent)" }} />
                  </span>
                </span>
              </div>
            ))}
            {!top.length && <div className="empty"><h3>No runs yet</h3>Start one with ⌘N.</div>}
          </div>
        </div>
      </motion.div>

      <motion.div variants={itemV} className="card">
        <div className="card-h">
          <h3>Build observatory</h3>
          <span className="sub">every file your agents touched</span>
          <div className="right legend">
            <span><i style={{ background: "var(--green)" }} />Edited</span>
            <span><i style={{ background: "var(--amber)" }} />Written</span>
            <span><i style={{ background: "var(--blue)" }} />Read only</span>
          </div>
        </div>
        <div className="card-b">
          <Observatory sessions={sessions} />
        </div>
      </motion.div>
    </motion.div>
  );
}
