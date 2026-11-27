// A run: the conversation takes the page; details, files, browser and terminal for
// this run live in a sidebar you can toggle (⌘\), like Claude Code.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, on, fmt, type HEvent, type Session, type Project } from "../api";
import { Icon } from "./Icon";
import { ModelEffortPicker, modelLabel } from "./ModelPicker";
import { Composer, agentsFor, mentionsToText } from "./Composer";
import { AskCards, useAsks } from "./asks";
import { Popover, Num, Shimmer, spring } from "./ui";
import { Chat } from "./chat";
import { RunCtx, Ref } from "./ctx";
import { RunBrowser, RunFiles, RunTerminal } from "./RunTools";

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^\s'"`)<>\]]*/g;
const ANY_URL = /https?:\/\/[^\s'"`)<>\]]+/g;

type P<K extends HEvent["payload"]["kind"]> = Extract<HEvent["payload"], { kind: K }>;
type Tab = "details" | "files" | "browser" | "terminal";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "details", label: "Details", icon: "details" },
  { id: "files", label: "Files", icon: "folder" },
  { id: "browser", label: "Browser", icon: "globe" },
  { id: "terminal", label: "Terminal", icon: "term" },
];

const STATUS: Record<string, [string, string]> = {
  running: ["blue", "Running"],
  done: ["green", "Completed"],
  error: ["red", "Failed"],
  stopped: ["", "Stopped"],
};

function loadPanel(): { open: boolean; tab: Tab; width: number } {
  try {
    const v = JSON.parse(localStorage.getItem("vzn.runPanel") ?? "");
    return { open: v.open ?? true, tab: v.tab ?? "details", width: Math.min(720, Math.max(320, v.width ?? 380)) };
  } catch {
    return { open: true, tab: "details", width: 380 };
  }
}
// Per-run state that should survive switching between runs.
const runState = new Map<string, { url: string | null; file: string | null }>();

// Sections of the Details tab you folded away stay folded.
function useFold() {
  const [fold, setFold] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("vzn.fold") ?? "{}"); } catch { return {}; }
  });
  const toggle = (k: string) => setFold((f) => {
    const n = { ...f, [k]: !f[k] };
    try { localStorage.setItem("vzn.fold", JSON.stringify(n)); } catch {}
    return n;
  });
  return { fold, toggle };
}
function Sec({ id, title, extra, fold, children }: { id: string; title: React.ReactNode; extra?: React.ReactNode; fold: ReturnType<typeof useFold>; children: React.ReactNode }) {
  const shut = !!fold.fold[id];
  return (
    <section className={`sec ${shut ? "shut" : ""}`}>
      <h4 onClick={() => fold.toggle(id)}>
        <Icon name="chev" size={11} className="sec-chev" />
        {title}
        {extra}
      </h4>
      <AnimatePresence initial={false}>
        {!shut && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} style={{ overflow: "hidden" }}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export function SessionView({ session, projects, sessions, onOpen, onDeleted }: { session: Session; projects: Project[]; sessions: Session[]; onOpen: (id: string) => void; onDeleted: () => void }) {
  const fold = useFold();
  const { asks, drop } = useAsks(session.id);
  const [events, setEvents] = useState<HEvent[]>([]);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const [panel, setPanel] = useState(loadPanel);
  const [url, setUrl] = useState<string | null>(runState.get(session.id)?.url ?? null);
  const [file, setFile] = useState<string | null>(runState.get(session.id)?.file ?? null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const running = session.status === "running";

  useEffect(() => {
    try { localStorage.setItem("vzn.runPanel", JSON.stringify(panel)); } catch {}
  }, [panel]);
  useEffect(() => {
    setUrl(runState.get(session.id)?.url ?? null);
    setFile(runState.get(session.id)?.file ?? null);
  }, [session.id]);
  useEffect(() => {
    runState.set(session.id, { url, file });
  }, [url, file, session.id]);

  const show = (tab: Tab) => setPanel((p) => ({ ...p, open: !(p.open && p.tab === tab), tab }));
  const links = useMemo(
    () => ({
      cwd: session.cwd,
      openFile: (p: string) => { setFile(p); setPanel((x) => ({ ...x, open: true, tab: "files" })); },
      openUrl: (u: string) => { setUrl(u); setPanel((x) => ({ ...x, open: true, tab: "browser" })); },
    }),
    [session.cwd],
  );

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "\\") { e.preventDefault(); setPanel((p) => ({ ...p, open: !p.open })); }
      if (e.key === "j") { e.preventDefault(); e.stopImmediatePropagation(); show("terminal"); }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, []);

  useEffect(() => {
    stick.current = true;
    api.events(session.id).then(setEvents);
    const subs = [
      on.event((e) => {
        if (e.session_id === session.id) setEvents((p) => (p.some((x) => x.id === e.id) ? p : [...p, e]));
      }),
    ];
    return () => subs.forEach((s) => s.then((u) => u()));
  }, [session.id]);

  // Follow new output while you're at the bottom; leave you alone if you scrolled up.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  const { lastUsage, summary, model } = useMemo(() => {
    let lastUsage: P<"usage"> | null = null;
    let summary: P<"summary"> | null = null;
    let model: string | null = null;
    for (const e of events) {
      const p = e.payload;
      if (p.kind === "init" && p.model) model = p.model;
      if (p.kind === "usage") lastUsage = p;
      if (p.kind === "summary") summary = p;
    }
    return { lastUsage: lastUsage as P<"usage"> | null, summary: summary as P<"summary"> | null, model };
  }, [events]);

  const send = async () => {
    if (!draft.trim()) return;
    setErr("");
    try {
      const names = (await agentsFor(session.cwd)).map((a) => a.name);
      await api.followUp(session.id, mentionsToText(draft, names), fuModel !== (session.model ?? "") ? fuModel : undefined, fuEffort || undefined);
      setDraft("");
      stick.current = true;
    } catch (e) {
      setErr(String(e));
    }
  };

  const [logged, setLogged] = useState(false);
  const logToBrain = async () => {
    setErr("");
    try {
      await api.brainAction("log", "", session.id);
      setLogged(true);
    } catch (e) {
      setErr(String(e));
    }
  };

  // Live to-dos: Claude's TaskCreate/TaskUpdate (or TodoWrite), Codex's plan (mapped to TodoWrite).
  const todos = useMemo(() => {
    type T = { id: string; text: string; active?: string; status: string };
    let list: T[] = [];
    let n = 0;
    const results = new Map<string, string>();
    for (const e of events) if (e.payload.kind === "tool_result") results.set(e.payload.tool_use_id, e.payload.content);
    for (const e of events) {
      const p = e.payload;
      if (p.kind !== "tool_use") continue;
      const i = p.input ?? {};
      if (p.name === "TodoWrite" && Array.isArray(i.todos)) {
        list = i.todos.map((t: any, k: number) => ({ id: String(k + 1), text: t.content ?? t.text ?? "", active: t.activeForm, status: t.status ?? "pending" }));
      } else if (p.name === "TaskCreate") {
        n++;
        const m = /#?(\d+)/.exec(results.get(p.id) ?? "");
        list.push({ id: m ? m[1] : String(n), text: i.subject ?? i.description ?? "Task", active: i.activeForm, status: "pending" });
      } else if (p.name === "TaskUpdate" && i.taskId != null) {
        const t = list.find((x) => x.id === String(i.taskId));
        if (t) {
          if (i.status) t.status = i.status;
          if (i.subject) t.text = i.subject;
          if (i.activeForm) t.active = i.activeForm;
        }
        if (i.status === "deleted") list = list.filter((x) => x.id !== String(i.taskId));
      }
    }
    return list;
  }, [events]);
  const doneCount = todos.filter((t) => t.status === "completed").length;
  const [fuModel, setFuModel] = useState(session.model ?? "");
  const [fuEffort, setFuEffort] = useState("");
  const lastResult = [...events].reverse().find((e) => e.payload.kind === "result")?.payload as P<"result"> | undefined;

  const [pillCls, pillLabel] = STATUS[session.status] ?? ["", session.status];
  const ctxUsed = lastUsage ? lastUsage.input + lastUsage.cache_read + lastUsage.cache_write : 0;
  const CTX = /\[1m\]/i.test(model ?? session.model ?? "") || ctxUsed > 200_000 ? 1_000_000 : 200_000;
  const ctxCells = useMemo(() => {
    const cell = CTX / 200;
    const cached = Math.round((lastUsage?.cache_read ?? 0) / cell);
    const fresh = Math.round(((lastUsage?.input ?? 0) + (lastUsage?.cache_write ?? 0)) / cell);
    const out = Math.round((lastUsage?.output ?? 0) / cell);
    return Array.from({ length: 200 }, (_, i) =>
      i < cached ? "var(--violet)" : i < cached + fresh ? "var(--blue)" : i < cached + fresh + out ? "#8e8e93" : "",
    );
  }, [lastUsage]);

  // What's filling the context: the first request's size is the fixed part (system
  // prompt, tools, CLAUDE.md, skills); the rest is estimated from text sizes (~4 chars a token).
  const breakdown = useMemo(() => {
    const firstUsage = events.find((e) => e.payload.kind === "usage")?.payload as P<"usage"> | undefined;
    const base = firstUsage ? firstUsage.input + firstUsage.cache_read + firstUsage.cache_write : 0;
    const firstPrompt = events.find((e) => e.payload.kind === "user_prompt")?.payload as P<"user_prompt"> | undefined;
    const sys = Math.max(0, base - Math.round((firstPrompt?.text.length ?? 0) / 4));
    const names = new Map<string, string>();
    for (const e of events) if (e.payload.kind === "tool_use") names.set(e.payload.id, e.payload.name);
    const cat = { files: 0, shell: 0, search: 0, mcp: 0, chat: 0 };
    for (const e of events) {
      const p = e.payload;
      if (p.kind === "tool_result") {
        const n = names.get(p.tool_use_id) ?? "";
        const t = Math.round(p.content.length / 4);
        if (n.startsWith("mcp__")) cat.mcp += t;
        else if (["Read", "NotebookRead"].includes(n)) cat.files += t;
        else if (["Bash", "BashOutput"].includes(n)) cat.shell += t;
        else if (["Grep", "Glob", "LS", "WebFetch", "WebSearch"].includes(n)) cat.search += t;
        else cat.chat += t;
      } else if (p.kind === "text" || p.kind === "user_prompt" || p.kind === "thinking") cat.chat += Math.round(p.text.length / 4);
      else if (p.kind === "tool_use") cat.chat += Math.round(JSON.stringify(p.input ?? "").length / 4);
    }
    const used = ctxUsed || 1;
    const dyn = cat.files + cat.shell + cat.search + cat.mcp + cat.chat;
    const room = Math.max(0, used - sys);
    const k = dyn > room && dyn > 0 ? room / dyn : 1;
    const rows = [
      { label: "System, tools, CLAUDE.md, skills", v: Math.min(sys, used), c: "var(--slate)" },
      { label: "Files read", v: cat.files * k, c: "var(--blue)" },
      { label: "Shell output", v: cat.shell * k, c: "var(--amber)" },
      { label: "Search and web", v: cat.search * k, c: "var(--teal)" },
      { label: "MCP tools", v: cat.mcp * k, c: "var(--violet)" },
      { label: "Messages and tool calls", v: cat.chat * k, c: "#8e8e93" },
    ];
    const known = rows.reduce((a, r) => a + r.v, 0);
    if (used - known > used * 0.04) rows.push({ label: "Other", v: used - known, c: "var(--line-2)" });
    return rows.filter((r) => r.v > 0);
  }, [events, ctxUsed]);

  const urls = useMemo(() => {
    const set = new Set<string>();
    for (const e of events) {
      const p: any = e.payload;
      const text = p.kind === "tool_result" ? p.content : p.kind === "text" ? p.text : "";
      for (const m of String(text).matchAll(URL_RE)) set.add(m[0].replace(/[.,;:]+$/, "").replace("0.0.0.0", "localhost"));
    }
    return [...set];
  }, [events]);
  const project = projects.find((p) => p.id === session.project_id) ?? null;

  const allLinks = useMemo(() => {
    const set = new Set(urls);
    for (const e of events) if (e.payload.kind === "text") for (const m of e.payload.text.matchAll(ANY_URL)) set.add(m[0].replace(/[.,;:]+$/, ""));
    return [...set];
  }, [events, urls]);
  const parent = session.parent_id ? sessions.find((x) => x.id === session.parent_id) ?? null : null;
  const threads = sessions.filter((x) => x.parent_id === session.id);
  const isMain = session.kind === "orchestrator";
  const tokAll = session.input_tokens + session.cache_read_tokens + session.cache_write_tokens + session.output_tokens || 1;
  const modelName = (() => {
    const id = (model ?? session.model ?? "").replace(/\[.*\]$/, "");
    const l = modelLabel(session.engine, id);
    return l === "Default" ? (id || session.engine) : l;
  })();
  const current = [...todos].find((t) => t.status === "in_progress");

  const startDrag = (e: React.MouseEvent) => {
    const x0 = e.clientX, w0 = panel.width;
    const move = (ev: MouseEvent) => setPanel((p) => ({ ...p, width: Math.min(720, Math.max(320, w0 - (ev.clientX - x0))) }));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.classList.remove("resizing"); };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <RunCtx.Provider value={links}>
      <div className="runpage">
        <div className="run-main">
          <div className="run-top">
            <span className={`pill ${pillCls}`}>
              {session.status === "done" ? <Icon name="check" size={12} /> : <span className="d" />}
              {pillLabel}
            </span>
            {isMain && <span className="pill violet"><Icon name="thread" size={11} /> Main chat</span>}
            {session.agent && <span className="pill">@{session.agent}</span>}
            {parent && <button className="chip" onClick={() => onOpen(parent.id)} title="Open the main chat"><Icon name="back" size={12} /> Main chat</button>}
            <span className="run-sum">
              {summary?.needs_action ? <span className="amber">Needs you: {summary.needs_action}</span> : current?.active ? <Shimmer>{current.active}</Shimmer> : summary?.text ?? ""}
            </span>
            {todos.length > 0 && (
              <button className="chip" onClick={() => setPanel((p) => ({ ...p, open: true, tab: "details" }))} title="To-dos">
                <span className="todo-ring" style={{ ["--p" as any]: `${(doneCount / todos.length) * 360}deg` }} />
                {doneCount}/{todos.length}
              </button>
            )}
            <div className="run-tabs">
              <button className={`icon-btn ${panel.open ? "on" : ""}`} title="Toggle sidebar  ⌘\" onClick={() => setPanel((p) => ({ ...p, open: !p.open }))}>
                <Icon name="panel" size={14} />
              </button>
            </div>
          </div>

          <div
            className="run-scroll sel"
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
          >
            <div className="run-col">
              <Chat events={events} cwd={session.cwd} running={running} waitingLabel={current?.active ? `${current.active}…` : undefined} />
            </div>
          </div>

          <div className="run-compose">
            <div className="run-col">
              {lastResult?.denials && lastResult.denials.length > 0 && !running && (
                <div className="notice amber">
                  Blocked by permission mode: {[...new Set(lastResult.denials)].join(", ")}. Start a run with "Accept edits" or "Bypass all" if it needs these.
                </div>
              )}
              <AskCards asks={asks} drop={drop} />
              <Composer
                cwd={session.cwd}
                value={draft}
                onChange={setDraft}
                onSubmit={send}
                disabled={running}
                placeholder={running ? "Running… stop it or wait to follow up" : session.engine === "claude" ? "Follow up in this run  ⌘↵" : "Codex runs can't be continued yet"}
                right={
                  <>
                    {running && <button className="btn sm danger" onClick={() => api.stop(session.id)}><Icon name="stop" size={12} /> Stop</button>}
                    {session.engine === "claude" && <ModelEffortPicker engine={session.engine} model={fuModel} effort={fuEffort} onModel={setFuModel} onEffort={setFuEffort} />}
                  </>
                }
              />
              {err && <div className="err" style={{ padding: "6px 4px 0" }}>{err}</div>}
            </div>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {panel.open && (
            <motion.aside
              className="run-panel"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: panel.width, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
            >
              <div className="rp-drag" onMouseDown={startDrag} />
              <div className="rp-inner" style={{ width: panel.width }}>
                <div className="rp-tabs">
                  {TABS.map((t) => (
                    <button key={t.id} className={panel.tab === t.id ? "on" : ""} onClick={() => setPanel((p) => ({ ...p, tab: t.id }))}>
                      {panel.tab === t.id && <motion.span layoutId="rp-pill" className="seg-pill" transition={spring} />}
                      <span><Icon name={t.icon} size={12} /> {t.label}</span>
                    </button>
                  ))}
                </div>
                <div className="rp-body">
                  {panel.tab === "files" && <RunFiles sessionId={session.id} cwd={session.cwd} open={file} onOpen={setFile} />}
                  {panel.tab === "browser" && <RunBrowser sessionId={session.id} url={url} links={allLinks} onUrl={setUrl} />}
                  {panel.tab === "terminal" && <RunTerminal sessionId={session.id} cwd={session.cwd} />}
                  {panel.tab === "details" && (
                    <div className="rp-scroll rp-details">
                      {summary?.text && <div className="rp-summary">{summary.text}</div>}

                      <div className="rp-actions">
                        <Popover
                          place="down"
                          width={240}
                          trigger={(o, t) => (
                            <button className={`chip ${o ? "on" : ""}`} onClick={t} title="Project">
                              <span className="proj-dot" style={{ background: project?.color || "var(--line-2)" }} />
                              <span>{project?.name ?? "No project"}</span>
                            </button>
                          )}
                        >
                          {(close) => (
                            <div className="menu">
                              <div className="menu-label">Move to project</div>
                              {[null, ...projects].map((p) => (
                                <button key={p?.id ?? "none"} className={`menu-item ${session.project_id === (p?.id ?? null) ? "on" : ""}`} onClick={async () => { await api.setSessionProject(session.id, p?.id ?? null); close(); }}>
                                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                                    <span className="proj-dot" style={{ background: p?.color || (p ? "var(--accent)" : "var(--line-2)") }} />
                                    {p?.name ?? "No project"}
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}
                        </Popover>
                        <button className="btn sm" disabled={running || session.engine !== "claude" || logged} onClick={logToBrain}>
                          <Icon name="brain" size={13} /> {logged ? "Logging…" : "Log to brain"}
                        </button>
                        {!running && (
                          <button
                            className="icon-btn sm"
                            title="Delete from VZN (Claude's own transcript stays)"
                            onClick={async () => {
                              if (confirm("Delete this run from VZN? Claude's own transcript stays.")) {
                                await api.remove(session.id);
                                onDeleted();
                              }
                            }}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        )}
                      </div>

                      <Sec id="run" fold={fold} title="This run">
                      <div className="kv">
                        <div><span>Started</span><b>{new Date(session.created_at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b></div>
                        <div><span>Folder</span><b><Ref target={session.cwd}>{fmt.short(session.cwd)}</Ref></b></div>
                        <div><span>Model</span><b>{modelName}</b></div>
                        {session.agent && <div><span>Agent</span><b><span className="agent-dot" style={{ background: "var(--accent)", display: "inline-block", marginRight: 6 }} />@{session.agent}</b></div>}
                        {parent && <div><span>Main chat</span><b><a className="ref" onClick={() => onOpen(parent.id)}>{parent.title}</a></b></div>}
                        {session.kind === "imported" && <div><span>From</span><b>Claude Code history</b></div>}
                        <div><span>Mode</span><b>{session.permission_mode ?? "default"}</b></div>
                        <div><span>Duration</span><b>{session.duration_ms ? fmt.dur(session.duration_ms) : running ? "running" : "—"}</b></div>
                        <div><span>Turns</span><b>{session.turns}</b></div>
                        <div><span>Cost</span><b><Num value={session.cost_usd} format={fmt.usd} /></b></div>
                        <div><span>Tokens</span><b>{fmt.tok(tokAll)}</b></div>
                      </div>
                      <div className="meter" style={{ height: 5, marginTop: 2 }}>
                        <i style={{ width: `${(session.input_tokens + session.cache_write_tokens) / tokAll * 100}%`, background: "var(--blue)" }} />
                        <i style={{ width: `${session.cache_read_tokens / tokAll * 100}%`, background: "var(--violet)" }} />
                        <i style={{ width: `${session.output_tokens / tokAll * 100}%`, background: "#8e8e93" }} />
                      </div>
                      <div className="legend" style={{ marginTop: 2 }}>
                        <span><i style={{ background: "var(--blue)" }} />In {fmt.tok(session.input_tokens + session.cache_write_tokens)}</span>
                        <span><i style={{ background: "var(--violet)" }} />Cached {fmt.tok(session.cache_read_tokens)}</span>
                        <span><i style={{ background: "#8e8e93" }} />Out {fmt.tok(session.output_tokens)}</span>
                      </div>
                      </Sec>

                      {(isMain || threads.length > 0) && (
                        <Sec id="threads" fold={fold} title={<>Threads</>} extra={<span>{threads.filter((t) => t.status === "running").length} running · {threads.length}</span>}>
                          <div className="threads">
                            {!threads.length && <div className="mute" style={{ fontSize: 12 }}>The main chat starts threads as it works. Ask it to split the job up.</div>}
                            {threads.map((t) => (
                              <button key={t.id} className="thread-row" onClick={() => onOpen(t.id)}>
                                <span className={`dot ${t.status}`} />
                                <span className="t">{t.title}</span>
                                <span className="mute">{t.agent ? `@${t.agent} · ` : ""}{(t.model ?? "").replace(/\[1m\]/, " 1M") || "default"}</span>
                              </button>
                            ))}
                          </div>
                        </Sec>
                      )}

                      {todos.length > 0 && (
                        <Sec id="todos" fold={fold} title="To-dos" extra={<span>{doneCount} of {todos.length}</span>}>
                          <div className="todos">
                            {todos.map((t) => (
                              <motion.div key={t.id} layout className={`todo ${t.status}`} transition={spring}>
                                <span className="box">
                                  <AnimatePresence>
                                    {t.status === "completed" && (
                                      <motion.span initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 600, damping: 20 }} style={{ display: "flex" }}>
                                        <Icon name="check" size={11} />
                                      </motion.span>
                                    )}
                                  </AnimatePresence>
                                </span>
                                <span>{t.status === "in_progress" && t.active ? <Shimmer>{t.active}</Shimmer> : t.text}</span>
                              </motion.div>
                            ))}
                          </div>
                        </Sec>
                      )}

                      <Sec id="context" fold={fold} title="Context window" extra={<span>{fmt.tok(ctxUsed)} of {CTX === 1_000_000 ? "1M" : "200k"}</span>}>
                        <div className="ctx-grid">{ctxCells.map((c, i) => <i key={i} style={c ? { background: c } : undefined} />)}</div>
                        {breakdown.length > 0 && (
                          <>
                            <div className="cbar" style={{ marginTop: 10 }}>
                              {breakdown.map((r) => <i key={r.label} style={{ width: `${(r.v / (ctxUsed || 1)) * 100}%`, background: r.c }} title={r.label} />)}
                            </div>
                            <div className="clist">
                              {breakdown.map((r) => <div key={r.label}><i style={{ background: r.c }} />{r.label}<b>{fmt.tok(Math.round(r.v))}</b></div>)}
                            </div>
                          </>
                        )}
                      </Sec>

                      <section>
                        <button className="btn sm ghost" onClick={() => revealItemInDir(session.cwd)}><Icon name="folder" size={12} /> Show folder in Finder</button>
                      </section>
                    </div>
                  )}
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </RunCtx.Provider>
  );
}
