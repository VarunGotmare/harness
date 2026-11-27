import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, LayoutGroup } from "motion/react";
import { api, on, fmt, type Session, type Totals, type EngineInfo, type PlanLimits, type Project } from "./api";
import { NewSession } from "./components/NewSession";
import { SessionView } from "./components/SessionView";
import { Overview } from "./components/Overview";
import { BrainHome } from "./components/BrainHome";
import { SettingsView } from "./components/Settings";
import { Terminal } from "./components/Terminal";
import { Files } from "./components/Files";
import { Preview } from "./components/Preview";
import { Ledger } from "./components/Ledger";
import { Integrations } from "./components/Integrations";
import { ProjectView } from "./components/ProjectView";
import { AgentsView } from "./components/Agents";
import { CityView } from "./components/City";
import { Icon } from "./components/Icon";
import { MenuProvider, useMenu } from "./components/ctx";
import { Boundary } from "./components/Boundary";
import { Num, spring } from "./components/ui";
import { applyTheme, loadTheme } from "./theme";

export type View = "new" | "session" | "overview" | "terminal" | "files" | "preview" | "brain" | "ledger" | "integrations" | "settings" | "project" | "agents" | "city";

const NAV: { id: View; label: string; icon: string; key?: string; group: string }[] = [
  { id: "new", label: "New session", icon: "plus", key: "⌘N", group: "" },
  { id: "overview", label: "Overview", icon: "overview", group: "" },
  { id: "city", label: "City", icon: "city", group: "" },
  { id: "agents", label: "Agents", icon: "agent", group: "" },
  { id: "brain", label: "Second brain", icon: "brain", group: "Insight" },
  { id: "ledger", label: "Mistake ledger", icon: "alert", group: "Insight" },
  { id: "integrations", label: "Plugins & MCP", icon: "plug", group: "Setup" },
  { id: "settings", label: "Settings", icon: "settings", group: "Setup" },
];

function loadSide() {
  try {
    const v = JSON.parse(localStorage.getItem("vzn.side") ?? "{}");
    return { open: v.open ?? true, width: Math.min(420, Math.max(200, v.width ?? 252)), fold: (v.fold ?? {}) as Record<string, boolean>, history: !!v.history };
  } catch {
    return { open: true, width: 252, fold: {} as Record<string, boolean>, history: false };
  }
}

/** Shows a toast when VZN brings in new Claude Code sessions. */
function ImportToast({ onDone }: { onDone: () => void }) {
  const { toast } = useMenu();
  useEffect(() => {
    const sub = on.imported((r) => {
      if (r.imported || r.updated) {
        toast(`Brought in ${r.imported ? `${r.imported} Claude Code session${r.imported > 1 ? "s" : ""}` : ""}${r.imported && r.updated ? ", " : ""}${r.updated ? `${r.updated} updated` : ""}`);
        onDone();
      }
    });
    return () => { sub.then((u) => u()); };
  }, []);
  return null;
}

export default function App() {
  const [side, setSide] = useState(loadSide);
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  useEffect(() => { try { localStorage.setItem("vzn.side", JSON.stringify(side)); } catch {} }, [side]);
  const foldSide = (k: string) => setSide((x) => ({ ...x, fold: { ...x.fold, [k]: !x.fold[k] } }));
  const dragSide = (e: React.MouseEvent) => {
    const x0 = e.clientX, w0 = side.width;
    const move = (ev: MouseEvent) => setSide((p) => ({ ...p, width: Math.min(420, Math.max(200, w0 + ev.clientX - x0)) }));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.classList.remove("resizing"); };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const [allSessions, setSessions] = useState<Session[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("new");
  const [totals, setTotals] = useState<Totals | null>(null);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [limits, setLimits] = useState<PlanLimits | null>(null);
  const [filter, setFilter] = useState("");
  const [wsDir, setWsDir] = useState("");
  const [termSeed, setTermSeed] = useState<{ cwd: string; n: number } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [termOpened, setTermOpened] = useState(false);
  // Sessions brought in from Claude Code stay out of every count, list and the City unless you switch CLI on.
  const sessions = useMemo(() => (side.history ? allSessions : allSessions.filter((x) => x.kind !== "imported")), [allSessions, side.history]);

  const refreshTotals = useCallback(() => {
    api.totals().then(setTotals).catch(() => {});
  }, []);
  const refreshProjects = useCallback(() => api.projects().then(setProjects).catch(() => {}), []);

  useEffect(() => {
    loadTheme().then(applyTheme);
    api.sessions().then(setSessions);
    api.engineInfo().then((i) => {
      setInfo(i);
      setWsDir((d) => d || i.home);
    });
    api.settings().then((s) => s.default_cwd && setWsDir(s.default_cwd));
    api.planLimits().then((l) => l && setLimits(l.limits));
    api.ledger().then((l) => setMistakes(l.filter((m) => Date.now() - m.ts < 7 * 864e5).length)).catch(() => {});
    refreshProjects();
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
  }, [refreshTotals, refreshProjects]);

  const go = (v: View) => {
    if (v === "terminal") setTermOpened(true);
    setView(v);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "n") { e.preventDefault(); go("new"); }
      if (e.key === "b") { e.preventDefault(); setSide((x) => ({ ...x, open: !x.open })); }
      if (e.key === "k") { e.preventDefault(); document.getElementById("run-filter")?.focus(); }
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && NAV[n - 1]) { e.preventDefault(); go(NAV[n - 1].id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    document.querySelector(".view")?.scrollTo(0, 0);
  }, [view, selected, projectId]);

  const open = (id: string) => {
    setSelected(id);
    const s = sessions.find((x) => x.id === id);
    if (s) setWsDir(s.cwd);
    setView("session");
  };

  const pickProject = (id: string | null) => {
    setProjectId(id);
    const p = projects.find((x) => x.id === id);
    if (p) setWsDir(p.cwd);
  };

  const current = useMemo(() => sessions.find((s) => s.id === selected) ?? null, [sessions, selected]);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const shown = useMemo(
    () =>
      sessions.filter(
        (s) => (!projectId || s.project_id === projectId) && (!filter || (s.title + s.cwd).toLowerCase().includes(filter.toLowerCase())),
      ),
    [sessions, filter, projectId, side.history],
  );
  // Threads sit under their main chat (unless you're searching).
  const { top, kids } = useMemo(() => {
    const ids = new Set(shown.map((s) => s.id));
    const kids = new Map<string, Session[]>();
    for (const s of shown) if (s.parent_id && ids.has(s.parent_id) && !filter) kids.set(s.parent_id, [...(kids.get(s.parent_id) ?? []), s]);
    return { top: shown.filter((s) => !(s.parent_id && ids.has(s.parent_id) && !filter)), kids };
  }, [shown, filter]);
  const running = sessions.filter((s) => s.status === "running").length;

  const crumbs: string[] =
    view === "session" && current
      ? ["Runs", current.title]
      : view === "new"
        ? [project?.name ?? "Runs", "New session"]
        : view === "project" && project
          ? ["Projects", project.name]
          : [NAV.find((n) => n.id === view)?.label ?? view];

  const openTerminal = (cwd: string) => {
    setTermSeed({ cwd, n: Date.now() });
    go("terminal");
  };
  const openFiles = (cwd: string) => {
    setWsDir(cwd);
    go("files");
  };
  const openPreview = (url: string) => {
    setPreviewUrl(url);
    go("preview");
  };

  let lastGroup = "";
  return (
    <MenuProvider>
    <ImportToast onDone={() => api.sessions().then(setSessions)} />
    <div className={`app ${side.open ? "" : "side-shut"}`} style={{ gridTemplateColumns: side.open ? `${side.width}px 1fr` : "0px 1fr" }}>
      <aside className="side">
        {side.open && <div className="side-drag" onMouseDown={dragSide} onDoubleClick={() => setSide((x) => ({ ...x, width: 252 }))} />}
        <div className="brand">
          <div className="logo"><i /></div>
          <b>VZN</b>
          <span className="v">v0.6</span>
          <button className="icon-btn sm side-toggle" title="Hide sidebar  ⌘B" onClick={() => setSide((x) => ({ ...x, open: false }))}><Icon name="sidebar" size={14} /></button>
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
        <LayoutGroup id="nav">
          {NAV.map((n) => {
            const header = n.group && n.group !== lastGroup ? <div className="side-div" key={`g-${n.group}`} /> : null;
            lastGroup = n.group;
            return (
              <div key={n.id} style={{ display: "contents" }}>
                {header}
                <button className={`nav-item ${view === n.id ? "on" : ""}`} onClick={() => go(n.id)}>
                  {view === n.id && <motion.span layoutId="nav-on" className="nav-on" transition={spring} />}
                  <Icon name={n.icon} /> <span>{n.label}</span>
                  {n.key && <span className="count">{n.key}</span>}
                  {n.id === "ledger" && mistakes > 0 && <span className="count" style={{ color: "var(--red)" }}>{mistakes}</span>}
                </button>
              </div>
            );
          })}
        </LayoutGroup>

        <div className="side-section fold" onClick={() => foldSide("projects")}>
          <Icon name="chev" size={10} className={`sec-chev ${side.fold.projects ? "shut" : ""}`} />
          Projects
          <button onClickCapture={(e) => e.stopPropagation()} className="btn ghost sm" title="New project" onClick={() => { setProjectId(null); go("project"); }}>
            <Icon name="plus" size={13} />
          </button>
        </div>
        {!side.fold.projects && <>
        <div className={`proj ${!projectId ? "on" : ""}`} onClick={() => pickProject(null)}>
          <span className="proj-dot" style={{ background: "var(--line-2)" }} /> All runs <span className="n">{sessions.length}</span>
        </div>
        {projects.map((p) => (
          <div
            key={p.id}
            className={`proj ${projectId === p.id ? "on" : ""}`}
            onClick={() => pickProject(p.id)}
            onDoubleClick={() => { pickProject(p.id); go("project"); }}
            title="Double-click to edit"
          >
            <span className="proj-dot" style={{ background: p.color || "var(--accent)" }} /> {p.name}
            <span className="n">{sessions.filter((s) => s.project_id === p.id).length}</span>
          </div>
        ))}
        </>}

        <div className="side-label fold" onClick={() => foldSide("runs")}>
          <Icon name="chev" size={10} className={`sec-chev ${side.fold.runs ? "shut" : ""}`} />
          Runs
          {running ? (
            <span className="pill blue" style={{ marginLeft: 8, padding: "0 8px" }}>
              <span className="d" />
              {running} live
            </span>
          ) : null}
          {allSessions.some((x) => x.kind === "imported") && (
            <button
              className={`hist-toggle ${side.history ? "on" : ""}`}
              title={side.history ? "Hide sessions brought in from Claude Code" : "Show sessions brought in from Claude Code"}
              onClick={(e) => { e.stopPropagation(); setSide((x) => ({ ...x, history: !x.history })); }}
            >
              CLI {side.history ? "shown" : "hidden"}
            </button>
          )}
        </div>
        <div className="runs">
          <AnimatePresence initial={false}>
            {!side.fold.runs && top.map((s) => {
              const k = kids.get(s.id) ?? [];
              const unfolded = openThreads[s.id] ?? k.some((x) => x.id === selected);
              return (
                <motion.div key={s.id} layout="position" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}>
                  <RunRow s={s} on={s.id === selected && view === "session"} onClick={() => open(s.id)}
                    kids={k.length} unfolded={unfolded} onFold={() => setOpenThreads((o) => ({ ...o, [s.id]: !unfolded }))} />
                  {unfolded && k.map((c) => <RunRow key={c.id} s={c} child on={c.id === selected && view === "session"} onClick={() => open(c.id)} />)}
                </motion.div>
              );
            })}
          </AnimatePresence>
          {!shown.length && <div className="side-label">No runs yet</div>}
        </div>
        {!side.open && null}
        <div className="side-foot">
          <span>claude <b>{info?.claude.version?.split(" ")[0] ?? "not found"}</b></span>
          <span>collector <b>:{info?.collectorPort ?? "…"}</b></span>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          {!side.open && <button className="icon-btn sm" title="Show sidebar  ⌘B" onClick={() => setSide((x) => ({ ...x, open: true }))}><Icon name="sidebar" size={14} /></button>}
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
            <span className="pill">Today <Num value={totals?.cost_today_usd ?? 0} format={fmt.usd} /></span>
            <button className="btn primary sm" onClick={() => go("new")}>
              <Icon name="plus" size={13} /> New
            </button>
          </div>
        </div>

        <div className="view" style={{ position: "relative" }}>
          {termOpened && (
            <div style={{ display: view === "terminal" ? "block" : "none", height: "100%" }}>
              <Terminal cwd={wsDir} seed={termSeed} visible={view === "terminal"} />
            </div>
          )}
          <AnimatePresence mode="wait" initial={false}>
            {view !== "terminal" && (
              <motion.div
                key={view === "session" ? `s-${selected}` : view === "project" ? `p-${projectId}` : view}
                className="view-anim"
                style={{ height: ["files", "preview", "brain", "session", "city", "agents"].includes(view) ? "100%" : undefined }}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                {view === "new" && (
                  <NewSession onStarted={open} projects={projects} projectId={projectId} setProjectId={pickProject} sessions={sessions} onOpen={open} />
                )}
                {view === "session" && current && (
                  <SessionView
                    session={current}
                    projects={projects}
                    sessions={sessions}
                    onOpen={open}
                    onDeleted={() => { setSessions((s) => s.filter((x) => x.id !== current.id)); go("new"); }}
                  />
                )}
                {view === "session" && !current && (
                  <NewSession onStarted={open} projects={projects} projectId={projectId} setProjectId={pickProject} sessions={sessions} onOpen={open} />
                )}
                {view === "agents" && <Boundary name="Agents"><AgentsView cwd={project?.cwd ?? wsDir} onStarted={open} /></Boundary>}
                {view === "city" && <Boundary name="The City"><CityView sessions={sessions} projects={projects} onOpen={open} /></Boundary>}
                {view === "overview" && <Overview sessions={sessions} totals={totals} limits={limits} onOpen={open} />}
                {view === "files" && <Files root={wsDir} setRoot={setWsDir} sessionId={view === "files" ? selected : null} />}
                {view === "preview" && <Preview initial={previewUrl} sessions={sessions} />}
                {view === "brain" && <BrainHome onStarted={open} sessions={sessions} />}
                {view === "ledger" && <Ledger sessions={sessions} projects={projects} onOpen={open} onStarted={open} />}
                {view === "integrations" && <Integrations cwd={wsDir} />}
                {view === "settings" && <SettingsView onSaved={() => api.engineInfo().then(setInfo)} info={info} />}
                {view === "project" && (
                  <ProjectView
                    project={project}
                    sessions={sessions}
                    onSaved={(p) => { refreshProjects(); setProjectId(p.id); setWsDir(p.cwd); }}
                    onDeleted={() => { refreshProjects(); setProjectId(null); go("new"); }}
                    onOpen={open}
                    onNew={() => go("new")}
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>
    </div>
    </MenuProvider>
  );
}

function RunRow({ s, on, onClick, child, kids, unfolded, onFold }: { s: Session; on: boolean; onClick: () => void; child?: boolean; kids?: number; unfolded?: boolean; onFold?: () => void }) {
  return (
    <div className={`run ${on ? "on" : ""} ${child ? "child" : ""}`} onClick={onClick}>
      {kids ? (
        <button className="run-fold" onClick={(e) => { e.stopPropagation(); onFold?.(); }} title={unfolded ? "Hide threads" : "Show threads"}>
          <Icon name="chev" size={10} className={`sec-chev ${unfolded ? "" : "shut"}`} />
        </button>
      ) : <span className={`dot ${s.status}`} />}
      <div style={{ minWidth: 0 }}>
        <div className="t">{s.kind === "orchestrator" && <Icon name="thread" size={11} style={{ marginRight: 4, verticalAlign: -1, color: "var(--violet)" }} />}{s.title}</div>
        <div className="s">
          {s.agent ? `@${s.agent} · ` : ""}{child ? (s.model ?? "default").replace("[1m]", " 1M") : fmt.base(s.cwd) || "~"} · {fmt.ago(s.updated_at)}
          {kids ? ` · ${kids} thread${kids > 1 ? "s" : ""}` : ""}
          {s.kind === "imported" && <span className="tag-imp" title="Brought in from your Claude Code history">CLI</span>}
        </div>
      </div>
      <span className="c">{s.cost_usd ? fmt.usd(s.cost_usd) : ""}</span>
    </div>
  );
}
