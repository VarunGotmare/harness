import { useCallback, useEffect, useMemo, useState } from "react";
import { api, on, fmt, type Session, type Totals, type EngineInfo, type PlanLimits } from "./api";
import { NewSession } from "./components/NewSession";
import { SessionView } from "./components/SessionView";
import { Overview } from "./components/Overview";
import { Brain } from "./components/Brain";
import { SettingsView } from "./components/Settings";
import { Icon } from "./components/Icon";

type View = "new" | "session" | "overview" | "brain" | "settings";

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("overview");
  const [totals, setTotals] = useState<Totals | null>(null);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [limits, setLimits] = useState<PlanLimits | null>(null);
  const [filter, setFilter] = useState("");

  const refreshTotals = useCallback(() => {
    api.totals().then(setTotals).catch(() => {});
  }, []);

  useEffect(() => {
    api.sessions().then((s) => {
      setSessions(s);
      if (!s.length) setView("new");
    });
    api.engineInfo().then(setInfo);
    api.planLimits().then((l) => l && setLimits(l.limits));
    refreshTotals();
    const subs = [
      on.session((s) => {
        setSessions((prev) => [s, ...prev.filter((p) => p.id !== s.id)].sort((a, b) => b.updated_at - a.updated_at));
        refreshTotals();
      }),
      on.limits(setLimits),
      on.hook(() => refreshTotals()),
      on.otel(() => refreshTotals()),
    ];
    const t = setInterval(refreshTotals, 15000);
    return () => {
      clearInterval(t);
      subs.forEach((p) => p.then((u) => u()));
    };
  }, [refreshTotals]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "n") { e.preventDefault(); setView("new"); }
      if (e.key === "k") { e.preventDefault(); document.getElementById("run-filter")?.focus(); }
      if (e.key === "1") setView("overview");
      if (e.key === "2") setView("brain");
      if (e.key === "3") setView("settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const open = (id: string) => {
    setSelected(id);
    setView("session");
  };

  const current = useMemo(() => sessions.find((s) => s.id === selected) ?? null, [sessions, selected]);
  const shown = useMemo(
    () => sessions.filter((s) => !filter || (s.title + s.cwd).toLowerCase().includes(filter.toLowerCase())),
    [sessions, filter],
  );
  const running = sessions.filter((s) => s.status === "running").length;

  const crumbs: string[] =
    view === "session" && current
      ? ["Runs", current.title]
      : view === "new"
        ? ["Runs", "New session"]
        : [view === "brain" ? "Second brain" : view[0].toUpperCase() + view.slice(1)];

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <div className="logo"><i /></div>
          <b>VZN</b>
          <span className="v">v0.2</span>
        </div>
        <label className="search">
          <Icon name="search" />
          <input
            id="run-filter"
            placeholder="Search runs"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{ background: "none", border: 0, outline: "none", width: "100%", color: "var(--text)", padding: 0 }}
          />
          <kbd>⌘K</kbd>
        </label>
        <button className={`nav-item ${view === "new" ? "on" : ""}`} onClick={() => setView("new")}>
          <Icon name="plus" /> New session <span className="count">⌘N</span>
        </button>
        <button className={`nav-item ${view === "overview" ? "on" : ""}`} onClick={() => setView("overview")}>
          <Icon name="overview" /> Overview
        </button>
        <button className={`nav-item ${view === "brain" ? "on" : ""}`} onClick={() => setView("brain")}>
          <Icon name="brain" /> Second brain
        </button>
        <button className={`nav-item ${view === "settings" ? "on" : ""}`} onClick={() => setView("settings")}>
          <Icon name="settings" /> Settings
        </button>

        <div className="side-label">
          Runs
          {running ? (
            <span className="pill blue" style={{ marginLeft: 8, padding: "0 8px" }}>
              <span className="d" />
              {running} live
            </span>
          ) : null}
        </div>
        <div className="runs">
          {shown.map((s) => (
            <div key={s.id} className={`run ${s.id === selected && view === "session" ? "on" : ""}`} onClick={() => open(s.id)}>
              <span className={`dot ${s.status}`} />
              <div style={{ minWidth: 0 }}>
                <div className="t">{s.title}</div>
                <div className="s">
                  {fmt.short(s.cwd).split("/").slice(-1)[0] || "~"} · {fmt.ago(s.updated_at)}
                </div>
              </div>
              <span className="c">{s.cost_usd ? fmt.usd(s.cost_usd) : ""}</span>
            </div>
          ))}
          {!sessions.length && <div className="side-label">No runs yet</div>}
        </div>
        <div className="side-foot">
          <span>claude <b>{info?.claude.version?.split(" ")[0] ?? "not found"}</b></span>
          <span>codex <b>{info?.codex.version?.split(" ").slice(-1)[0] ?? "not found"}</b></span>
          <span>collector <b>:{info?.collectorPort ?? "…"}</b></span>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="crumbs">
            <span>VZN</span>
            {crumbs.map((c, i) => (
              <span key={i} style={{ display: "contents" }}>
                <Icon name="chev" size={13} />
                {i === crumbs.length - 1 ? <b>{c}</b> : <span>{c}</span>}
              </span>
            ))}
          </div>
          <div className="right">
            {limits?.five_hour != null && (
              <span className="pill" title="Plan usage reported by Claude Code">
                Plan 5h {Math.round(limits.five_hour * 100)}% · 7d {Math.round((limits.seven_day ?? 0) * 100)}%
              </span>
            )}
            <span className="pill">Today {fmt.usd(totals?.cost_today_usd ?? 0)}</span>
            <button className="btn primary sm" onClick={() => setView("new")}>
              <Icon name="plus" size={13} /> New
            </button>
          </div>
        </div>

        <div className="view">
          {view === "new" && <NewSession onStarted={open} />}
          {view === "session" && current && <SessionView key={current.id} session={current} />}
          {view === "session" && !current && <NewSession onStarted={open} />}
          {view === "overview" && <Overview sessions={sessions} totals={totals} limits={limits} onOpen={open} />}
          {view === "brain" && <Brain onStarted={open} sessions={sessions} />}
          {view === "settings" && <SettingsView onSaved={() => api.engineInfo().then(setInfo)} info={info} />}
        </div>
      </main>
    </div>
  );
}
