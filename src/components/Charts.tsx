// Spend and streak: a 30-day burn chart, the model mix ring and your coding streak.
import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { api, fmt, type Session } from "../api";
import { Icon } from "./Icon";
import { Num } from "./ui";
import { modelLabel } from "./ModelPicker";

const DAYS = 30;
const RING = ["var(--accent)", "var(--violet)", "var(--green)", "var(--amber)", "var(--teal)", "var(--red)"];

export function SpendCard({ sessions }: { sessions: Session[] }) {
  const [daily, setDaily] = useState<{ day: number; cost: number; tokens: number; sessions: number }[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    api.daily(120).then(setDaily).catch(() => {});
  }, [sessions.length]);

  const today = Math.floor(Date.now() / 86400000);
  const days = useMemo(() => {
    const by = new Map(daily.map((d) => [d.day, d]));
    return Array.from({ length: DAYS }, (_, i) => {
      const day = today - (DAYS - 1 - i);
      return { day, cost: by.get(day)?.cost ?? 0, runs: by.get(day)?.sessions ?? 0 };
    });
  }, [daily, today]);
  const max = Math.max(0.01, ...days.map((d) => d.cost));
  const total = days.reduce((a, d) => a + d.cost, 0);
  const prev = daily.filter((d) => d.day <= today - DAYS && d.day > today - 2 * DAYS).reduce((a, d) => a + d.cost, 0);

  const streak = useMemo(() => {
    const active = new Set(daily.filter((d) => d.sessions > 0).map((d) => d.day));
    let cur = 0;
    for (let d = active.has(today) ? today : today - 1; active.has(d); d--) cur++;
    let best = 0, run = 0;
    for (let d = today - 119; d <= today; d++) {
      run = active.has(d) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    const week = Array.from({ length: 7 }, (_, i) => active.has(today - 6 + i));
    return { cur, best, week };
  }, [daily, today]);

  const mix = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) {
      const k = s.model ? modelLabel(s.engine, s.model.replace(/\[.*\]$/, "")) : "Default";
      m.set(k, (m.get(k) ?? 0) + s.cost_usd);
    }
    const rows = [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const top = rows.slice(0, 5);
    const rest = rows.slice(5).reduce((a, [, v]) => a + v, 0);
    if (rest > 0) top.push(["Other", rest]);
    const sum = top.reduce((a, [, v]) => a + v, 0) || 1;
    return top.map(([k, v], i) => ({ k, v, f: v / sum, c: RING[i % RING.length] }));
  }, [sessions]);

  const R = 46, C = 2 * Math.PI * R;
  let acc = 0;
  const h = hover != null ? days[hover] : null;

  return (
    <div className="card">
      <div className="card-h">
        <div>
          <div className="sub" style={{ fontSize: 12.5 }}>Spend · last 30 days</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginTop: 2, letterSpacing: "-0.02em" }}>
            <Num value={total} format={fmt.usd} />
            {prev > 0 && (
              <span className={`pill ${total > prev ? "amber" : "green"}`} style={{ marginLeft: 10, verticalAlign: 4 }}>
                {total > prev ? "▲" : "▼"} {Math.abs(Math.round(((total - prev) / prev) * 100))}% vs last 30
              </span>
            )}
          </div>
        </div>
        <div className="right">
          <div className="streak">
            <div>
              <div className="big"><Icon name="flame" size={26} /><Num value={streak.cur} /></div>
              <div className="sub" style={{ fontSize: 12, marginTop: 4 }}>day streak · best {streak.best}</div>
            </div>
            <div className="week">
              {streak.week.map((on, i) => (
                <motion.i key={i} className={on ? "on" : ""} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.3 + i * 0.05, type: "spring", stiffness: 500, damping: 22 }} title={new Date((today - 6 + i) * 86400000).toLocaleDateString(undefined, { weekday: "short" })} />
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="card-b spend">
        <div>
          <div className="bars" onMouseLeave={() => setHover(null)}>
            {days.map((d, i) => (
              <motion.div
                key={d.day}
                className={`b ${d.cost ? "" : "zero"}`}
                style={{ height: `${Math.max(2, (d.cost / max) * 100)}%`, opacity: hover == null || hover === i ? undefined : 0.35 }}
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ delay: i * 0.012, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                onMouseEnter={() => setHover(i)}
              />
            ))}
          </div>
          <div className="bars-axis">
            <span>{new Date(days[0].day * 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
            <span>{h ? `${new Date(h.day * 86400000).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${fmt.usd(h.cost)} · ${h.runs} runs` : "hover a day"}</span>
            <span>Today</span>
          </div>
        </div>
        <div className="ring-wrap">
          <svg width="112" height="112" viewBox="0 0 112 112" style={{ flexShrink: 0 }}>
            <circle cx="56" cy="56" r={R} fill="none" stroke="var(--line)" strokeWidth="11" />
            {mix.map((m) => {
              const off = acc;
              acc += m.f;
              return (
                <motion.circle
                  key={m.k}
                  cx="56" cy="56" r={R} fill="none" stroke={m.c} strokeWidth="11" strokeLinecap="butt"
                  transform="rotate(-90 56 56)"
                  strokeDasharray={`${Math.max(0, m.f * C - 2)} ${C}`}
                  initial={{ strokeDashoffset: -off * C + C * 0.25, opacity: 0 }}
                  animate={{ strokeDashoffset: -off * C, opacity: 1 }}
                  transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                />
              );
            })}
            <text x="56" y="53" textAnchor="middle" fill="var(--text)" fontSize="15" fontWeight="600">{mix.length}</text>
            <text x="56" y="69" textAnchor="middle" fill="var(--mute)" fontSize="10.5">models</text>
          </svg>
          <div className="ring-leg">
            {mix.map((m) => (
              <div key={m.k}><i style={{ background: m.c }} />{m.k}<b>{Math.round(m.f * 100)}%</b></div>
            ))}
            {!mix.length && <div className="mute">No spend yet</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
