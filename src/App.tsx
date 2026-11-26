import { useCallback, useEffect, useMemo, useState } from "react";
import { api, on, fmt, type Session, type Totals, type EngineInfo, type PlanLimits } from "./api";
import { NewSession } from "./components/NewSession";
import { SessionView } from "./components/SessionView";
import { Observatory } from "./components/Observatory";
import { Brain } from "./components/Brain";
import { SettingsView } from "./components/Settings";

type View = "new" | "session" | "observatory" | "brain" | "settings";

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("new");
  const [totals, setTotals] = useState<Totals | null>(null);
  const [daily, setDaily] = useState<{ day: number; cost: number }[]>([]);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [limits, setLimits] = useState<PlanLimits | null>(null);

  const refreshTotals = useCallback(() => {
    api.totals().then(setTotals).catch(() => {});
    api.daily(14).then(setDaily).catch(() => {});
  }, []);

  useEffect(() => {
    api.sessions().then(setSessions);
    api.engineInfo().then(setInfo);
    refreshTotals();
    api.planLimits().then((l) => l && setLimits(l.limits));
    const subs = [
      on.limits(setLimits),
      on.session((s) => {
        setSessions((prev) => {
          const rest = prev.filter((p) => p.id !== s.id);
          return [s, ...rest].sort((a, b) => b.updated_at - a.updated_at);
        });
        refreshTotals();
      }),
      on.hook(() => refreshTotals()),
      on.otel(() => refreshTotals()),
    ];
    const t = setInterval(refreshTotals, 15000);
    return () => {
      clearInterval(t);
      subs.forEach((p) => p.then((u) => u()));
    };
  }, [refreshTotals]);

  // ⌘N / Ctrl+N for a new session, ⌘1-4 for views.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "n") { e.preventDefault(); setView("new"); }
      if (e.key === "1") setView(selected ? "session" : "new");
      if (e.key === "2") setView("observatory");
      if (e.key === "3") setView("brain");
      if (e.key === "4") setView("settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const open = (id: string) => {
    setSelected(id);
    setView("session");
  };

  const current = useMemo(() => sessions.find((s) => s.id === selected) ?? null, [sessions, selected]);

  const groups = useMemo(() => {
    const today = new Date().setHours(0, 0, 0, 0);
    const running = sessions.filter((s) => s.status === "running");
    const todayL = sessions.filter((s) => s.status !== "running" && s.updated_at >= today);
    const older = sessions.filter((s) => s.status !== "running" && s.updated_at < today);
    return [
      ["Running", running],
      ["Today", todayL],
      ["Earlier", older],
    ] as const;
  }, [sessions]);

  const maxDaily = Math.max(0.0001, ...daily.map((d) => d.cost));
  const todayKey = Math.floor(Date.now() / 86400000);

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="dot" />
          <h1>harness</h1>
          <span className="caps ver">v0.1</span>
        </div>
        <div className="nav">
          {(["session", "observatory", "brain", "settings"] as View[]).map((v) => (
            <button
              key={v}
              className={view === v || (v === "session" && view === "new") ? "on" : ""}
              onClick={() => setView(v === "session" && !selected ? "new" : v)}
            >
              {v === "session" ? "runs" : v === "observatory" ? "observe" : v}
            </button>
          ))}
        </div>
        <button className="newbtn" onClick={() => setView("new")}>
          New session <kbd>⌘N</kbd>
        </button>
        <div className="list">
          {groups.map(([label, list]) =>
            list.length ? (
              <div key={label}>
                <div className="caps group">{label}</div>
                {list.map((s) => (
                  <div
                    key={s.id}
                    className={`item ${s.id === selected && view === "session" ? "on" : ""}`}
                    onClick={() => open(s.id)}
                  >
                    <span className={`st ${s.status}`} />
                    <div style={{ minWidth: 0 }}>
                      <div className="t">{s.title}</div>
                      <div className="sub">
                        {s.engine} · {fmt.short(s.cwd).split("/").slice(-1)[0] || "~"} · {fmt.ago(s.updated_at)}
                      </div>
                    </div>
                    <span className="mono faint">{s.cost_usd ? fmt.usd(s.cost_usd) : ""}</span>
                  </div>
                ))}
              </div>
            ) : null,
          )}
          {!sessions.length && <div className="caps group">No sessions yet</div>}
        </div>
        <div className="side-foot">
          <div className="caps">
            claude <span className={info?.claude.version ? "lime" : "faint"}>{info?.claude.version?.split(" ")[0] ?? "not found"}</span>
          </div>
          <div className="caps">
            codex <span className={info?.codex.version ? "lime" : "faint"}>{info?.codex.version?.split(" ").slice(-1)[0] ?? "not found"}</span>
          </div>
          <div className="caps">collector :{info?.collectorPort ?? "…"}</div>
        </div>
      </aside>

      <main className="main">
        <div className="strip">
          <Stat label="Today" v={fmt.usd(totals?.cost_today_usd ?? 0)} />
          <Stat label="All time" v={fmt.usd(totals?.cost_usd ?? 0)} />
          <Stat
            label="Tokens"
            v={fmt.tok((totals?.input_tokens ?? 0) + (totals?.output_tokens ?? 0))}
            small={`+${fmt.tok(totals?.cache_read_tokens ?? 0)} cache`}
          />
          <Stat label="Sessions" v={`${totals?.sessions ?? 0}`} small={totals?.running ? `${totals.running} live` : undefined} />
          <Stat label="Files" v={`${totals?.files_touched ?? 0}`} />
          <Stat label="Hooks · OTel" v={`${totals?.hook_events ?? 0} · ${totals?.otel_points ?? 0}`} />
          <div className="stat grow">
            {limits && (
              <div className="limits" title="Plan usage, from the last Claude Code run">
                <Limit label="5h" v={limits.five_hour} resets={limits.five_hour_resets} />
                <Limit label="7d" v={limits.seven_day} resets={limits.seven_day_resets} />
              </div>
            )}
            <span className="caps">14d</span>
            <div className="spark" title="Cost per day, last 14 days">
              {Array.from({ length: 14 }).map((_, i) => {
                const day = todayKey - 13 + i;
                const d = daily.find((x) => x.day === day);
                const h = d ? Math.max(2, (d.cost / maxDaily) * 22) : 2;
                return <i key={i} className={day === todayKey ? "today" : ""} style={{ height: h }} />;
              })}
            </div>
          </div>
        </div>

        <div className="view">
          {view === "new" && <NewSession onStarted={open} />}
          {view === "session" && current && <SessionView key={current.id} session={current} />}
          {view === "session" && !current && <NewSession onStarted={open} />}
          {view === "observatory" && <Observatory sessions={sessions} />}
          {view === "brain" && <Brain onStarted={open} sessions={sessions} />}
          {view === "settings" && <SettingsView onSaved={() => api.engineInfo().then(setInfo)} info={info} />}
        </div>
      </main>
    </div>
  );
}

function Limit({ label, v, resets }: { label: string; v?: number; resets?: number }) {
  if (v == null) return null;
  const pct = Math.round(v * 100);
  return (
    <div className="limit">
      <div className="kv">
        <span className="caps">plan {label}</span>
        <span className="mono">{pct}%</span>
      </div>
      <div className={`bar ${pct > 80 ? "orange" : ""}`} style={{ margin: "3px 0 2px" }}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="caps faint" style={{ fontSize: 9 }}>resets {fmt.until(resets)}</div>
    </div>
  );
}

function Stat({ label, v, small }: { label: string; v: string; small?: string }) {
  return (
    <div className="stat">
      <div className="caps">{label}</div>
      <div className="v">
        {v}
        {small && <small>{small}</small>}
      </div>
    </div>
  );
}
