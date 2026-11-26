import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import { motion, AnimatePresence } from "motion/react";
import { api, on, fmt, type HEvent, type Session, type Hook, type Project, type Loadout } from "../api";
import { Observatory } from "./Observatory";
import { Icon } from "./Icon";
import { ModelEffortPicker, modelLabel } from "./ModelPicker";
import { Composer } from "./Composer";
import { Popover, Num, Shimmer, spring } from "./ui";

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^\s'"`)<>\]]*/g;

type P<K extends HEvent["payload"]["kind"]> = Extract<HEvent["payload"], { kind: K }>;

const LANES = [
  { id: "model", name: "Model", color: "#34405a" },
  { id: "read", name: "Read", color: "#6aa6ff" },
  { id: "edit", name: "Edit", color: "#3ecf8e" },
  { id: "shell", name: "Shell", color: "#f0a33a" },
  { id: "other", name: "Tools", color: "#c084fc" },
] as const;
type LaneId = (typeof LANES)[number]["id"];

function laneOf(name: string): LaneId {
  if (["Read", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "NotebookRead"].includes(name)) return "read";
  if (["Edit", "MultiEdit", "Write", "NotebookEdit"].includes(name)) return "edit";
  if (["Bash", "BashOutput", "KillShell"].includes(name)) return "shell";
  return "other";
}
const ICON: Record<LaneId, string> = { model: "spark", read: "file", edit: "edit", shell: "term", other: "plug" };

function toolArg(input: any): string {
  if (!input || typeof input !== "object") return "";
  return String(
    input.file_path ?? input.notebook_path ?? input.command ?? input.pattern ?? input.url ?? input.query ??
      input.description ?? input.prompt ?? JSON.stringify(input),
  ).split("\n")[0];
}
const short = (p: string, cwd: string) => (p.startsWith(cwd) ? p.slice(cwd.length).replace(/^\//, "") : fmt.short(p));
const STATUS: Record<string, [string, string]> = {
  running: ["blue", "Running"],
  done: ["green", "Completed"],
  error: ["red", "Failed"],
  stopped: ["", "Stopped"],
};

interface Step {
  id: string;
  name: string;
  input: any;
  lane: LaneId;
  start: number;
  end: number | null;
  result?: P<"tool_result">;
}
interface Bar { lane: LaneId; label: string; start: number; end: number; open: boolean; err: boolean; step?: Step }

export function SessionView({
  session,
  projects,
  onTerminal,
  onFiles,
  onPreview,
  onDeleted,
}: {
  session: Session;
  projects: Project[];
  onTerminal: () => void;
  onFiles: () => void;
  onPreview: (url: string) => void;
  onDeleted: () => void;
}) {
  const [events, setEvents] = useState<HEvent[]>([]);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<"steps" | "messages" | "raw">("messages");
  const [openSteps, setOpenSteps] = useState<Set<string>>(new Set());
  const [tip, setTip] = useState<{ x: number; y: number; bar: Bar } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [replay, setReplay] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const running = session.status === "running";

  useEffect(() => {
    api.events(session.id).then(setEvents);
    api.hooks().then((h) => setHooks(h.filter((x) => x.session_id === session.id)));
    const subs = [
      on.event((e) => {
        if (e.session_id === session.id) setEvents((p) => (p.some((x) => x.id === e.id) ? p : [...p, e]));
      }),
      on.hook((h) => {
        if (h.session_id === session.id) setHooks((p) => [h, ...p].slice(0, 80));
      }),
    ];
    return () => subs.forEach((s) => s.then((u) => u()));
  }, [session.id]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (tab === "messages" && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [events.length, tab]);

  // ----- derive steps, timeline bars, usage -----
  const { steps, bars, t0, t1, lastUsage, summary, model, loadout } = useMemo(() => {
    const results = new Map<string, HEvent>();
    for (const e of events) if (e.payload.kind === "tool_result") results.set(e.payload.tool_use_id, e);
    const steps: Step[] = [];
    const bars: Bar[] = [];
    let modelStart: number | null = null;
    let lastUsage: P<"usage"> | null = null;
    let summary: P<"summary"> | null = null;
    let model: string | null = null;
    let loadout: Loadout | null = null;
    for (const e of events) {
      const p = e.payload;
      if (p.kind === "init" && p.extras) loadout = p.extras;
      if (p.kind === "user_prompt" || p.kind === "tool_result") modelStart ??= e.ts;
      if (p.kind === "init" && p.model) model = p.model;
      if (p.kind === "usage") lastUsage = p;
      if (p.kind === "summary") summary = p;
      if ((p.kind === "text" || p.kind === "tool_use" || p.kind === "thinking") && modelStart != null) {
        if (e.ts - modelStart > 150) bars.push({ lane: "model", label: "Thinking", start: modelStart, end: e.ts, open: false, err: false });
        modelStart = null;
      }
      if (p.kind === "tool_use") {
        const r = results.get(p.id);
        const st: Step = { id: p.id, name: p.name, input: p.input, lane: laneOf(p.name), start: e.ts, end: r ? r.ts : null, result: r?.payload as P<"tool_result"> | undefined };
        steps.push(st);
        bars.push({ lane: st.lane, label: p.name.replace(/^mcp__[^_]+(_[^_]+)*__/, ""), start: e.ts, end: r ? Math.max(r.ts, e.ts + 200) : running ? now : e.ts + 400, open: !r, err: !!st.result?.is_error, step: st });
      }
      if (p.kind === "result" || p.kind === "exit") modelStart = null;
    }
    if (running && modelStart != null) bars.push({ lane: "model", label: "Thinking", start: modelStart, end: now, open: true, err: false });
    const t0 = events[0]?.ts ?? now;
    const t1 = Math.max(t0 + 1000, running ? now : events[events.length - 1]?.ts ?? now);
    return { steps, bars, t0, t1, lastUsage: lastUsage as P<"usage"> | null, summary: summary as P<"summary"> | null, model, loadout: loadout as Loadout | null };
  }, [events, running, now]);

  // Replay: a playhead sweeps the run at 0.5x / 1x / 2x (compressed so any run replays in ~10 s at 1x).
  useEffect(() => {
    if (replay == null) return;
    let raf = 0;
    let last = performance.now();
    const span = t1 - t0;
    const tick = (n: number) => {
      const dt = n - last;
      last = n;
      setReplay((r) => {
        if (r == null) return null;
        const next = r + (dt / 10000) * span * speed;
        return next >= t1 ? null : next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [replay != null, speed, t0, t1]);

  const span = t1 - t0;
  const pos = (t: number) => `${((t - t0) / span) * 100}%`;
  const ticks = useMemo(() => {
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    const sec = span / 1000;
    const step = steps.find((s) => sec / s <= 6) ?? 3600;
    const out: number[] = [];
    for (let s = step; s < sec; s += step) out.push(s);
    return out;
  }, [span]);
  const playhead = replay ?? (running ? now : null);

  const send = async () => {
    if (!draft.trim()) return;
    setErr("");
    try {
      await api.followUp(session.id, draft, fuModel !== (session.model ?? "") ? fuModel : undefined, fuEffort || undefined);
      setDraft("");
      setTab("messages");
    } catch (e) {
      setErr(String(e));
    }
  };

  const logToBrain = async () => {
    setErr("");
    try {
      await api.brainAction("log", "", session.id);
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
  const CTX = 200_000;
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

  const brainCalls = useMemo(
    () =>
      events
        .filter((e) => e.payload.kind === "tool_use" && /Second_Brain|brain/i.test((e.payload as P<"tool_use">).name) && (e.payload as P<"tool_use">).name.startsWith("mcp__"))
        .map((e) => {
          const p = e.payload as P<"tool_use">;
          const i = p.input ?? {};
          return { id: p.id, tool: p.name.split("__").pop() ?? p.name, arg: String(i.id ?? i.query ?? i.project ?? i.about ?? i.title ?? "") };
        }),
    [events],
  );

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

  const tokAll = session.input_tokens + session.cache_read_tokens + session.cache_write_tokens + session.output_tokens || 1;

  return (
    <div className="pad">
      <div className="s-head">
        <div style={{ minWidth: 0 }}>
          <div className="s-title">
            <h1>{session.title}</h1>
            <span className={`pill ${pillCls}`}>
              {session.status === "done" ? <Icon name="check" size={13} /> : <span className="d" />}
              {pillLabel}
            </span>
          </div>
          {summary?.text && (
            <div className="s-summary">
              {summary.text}
              {summary.needs_action && <span className="amber"> · needs you: {summary.needs_action}</span>}
            </div>
          )}
          <div className="s-meta">
            <span><Icon name="clock" /> {new Date(session.created_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
            <span><Icon name="folder" /> {fmt.short(session.cwd)}</span>
            <span><Icon name="turns" /> {session.turns} turns</span>
            <span><Icon name="coins" /> {fmt.tok(session.input_tokens + session.output_tokens + session.cache_read_tokens)} tokens</span>
          </div>
        </div>
        <div className="right">
          <Popover
            place="down"
            align="right"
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
                  <button
                    key={p?.id ?? "none"}
                    className={`menu-item ${session.project_id === (p?.id ?? null) ? "on" : ""}`}
                    onClick={async () => { await api.setSessionProject(session.id, p?.id ?? null); close(); }}
                  >
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="proj-dot" style={{ background: p?.color || (p ? "var(--accent)" : "var(--line-2)") }} />
                      {p?.name ?? "No project"}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Popover>
          <button className="icon-btn" title="Terminal in this folder" onClick={onTerminal}><Icon name="term" size={14} /></button>
          <button className="icon-btn" title="Browse this folder" onClick={onFiles}><Icon name="folder" size={14} /></button>
          {urls.length > 0 && (
            <button className="chip" title="Open the preview" onClick={() => onPreview(urls[urls.length - 1])}>
              <Icon name="globe" size={13} /> <span>{urls[urls.length - 1].replace(/^https?:\/\//, "")}</span>
            </button>
          )}
          <button className="btn" disabled={running || session.engine !== "claude"} onClick={logToBrain}>
            <Icon name="brain" /> Log to brain
          </button>
          {running ? (
            <button className="btn danger" onClick={() => api.stop(session.id)}><Icon name="stop" /> Stop</button>
          ) : (
            <button
              className="btn icon ghost"
              title="Delete from VZN (Claude's own transcript stays)"
              onClick={async () => {
                if (confirm("Delete this run from VZN? Claude's own transcript stays.")) {
                  await api.remove(session.id);
                  onDeleted();
                }
              }}
            >
              <Icon name="trash" />
            </button>
          )}
        </div>
      </div>

      {/* ---------- timeline ---------- */}
      <div className="card">
        <div className="card-h">
          <h3>Timeline</h3>
          <span className="sub">{fmt.dur(span)}</span>
          <div className="right">
            <div className="legend">
              {LANES.map((l) => <span key={l.id}><i style={{ background: l.color }} />{l.name}</span>)}
            </div>
            <button className="btn sm" disabled={running || !events.length} onClick={() => setReplay(replay == null ? t0 : null)}>
              {replay == null ? "▷ Replay" : "■ Stop"}
            </button>
            <div className="seg">
              {[0.5, 1, 2].map((s) => (
                <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>{s}x</button>
              ))}
            </div>
          </div>
        </div>
        <div className="card-b">
          <div className="tl-wrap">
            {LANES.map((l) => (
              <div className="tl-lane" key={l.id}>
                <span className="name">{l.name}</span>
                <div className="tl-track">
                  {bars.filter((b) => b.lane === l.id).map((b, i) => (
                    <div
                      key={i}
                      className={`tl-bar ${b.err ? "err" : ""} ${b.open ? "open" : ""}`}
                      style={{
                        left: pos(b.start),
                        width: `max(${b.lane === "model" ? 4 : 26}px, ${((b.end - b.start) / span) * 100}%)`,
                        background: l.color,
                        color: l.id === "model" ? "#c7d2fe" : "#0b0b0c",
                        opacity: replay != null && b.start > replay ? 0.12 : 1,
                      }}
                      onMouseMove={(e) => setTip({ x: e.clientX + 14, y: e.clientY + 14, bar: b })}
                      onMouseLeave={() => setTip(null)}
                      onClick={() => b.step && (setTab("steps"), setOpenSteps(new Set([b.step.id])))}
                    >
                      {b.err ? "✕ " : ""}{b.label}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div style={{ position: "absolute", left: 100, right: 0, top: 0, bottom: 0, pointerEvents: "none" }}>
              {ticks.map((s) => <div key={s} className="tl-grid" style={{ left: pos(t0 + s * 1000) }} />)}
              {playhead != null && (
                <div className="tl-now" style={{ left: pos(playhead) }}>
                  <span>{fmt.dur(playhead - t0)}</span>
                </div>
              )}
            </div>
            <div className="tl-axis">
              {ticks.map((s) => <span key={s} style={{ left: pos(t0 + s * 1000) }}>{s >= 60 ? `${Math.round(s / 60)}m` : `${s}s`}</span>)}
            </div>
          </div>
        </div>
      </div>
      {tip && (
        <div className="tl-tip" style={{ left: Math.min(tip.x, window.innerWidth - 340), top: tip.y }}>
          <h4>{tip.bar.step?.name ?? tip.bar.label}</h4>
          {tip.bar.step && <p>{short(toolArg(tip.bar.step.input), session.cwd)}</p>}
          {tip.bar.step?.result && <p style={{ color: tip.bar.err ? "var(--red)" : undefined }}>{tip.bar.step.result.content.slice(0, 160) || "(no output)"}</p>}
          <div className="f">
            <span>{fmt.dur(tip.bar.end - tip.bar.start)}</span>
            <span>{tip.bar.open ? "in progress" : tip.bar.err ? "failed" : "ok"}</span>
            <span>at {fmt.dur(tip.bar.start - t0)}</span>
          </div>
        </div>
      )}

      <div className="cols">
        {/* ---------- left: steps / messages / raw ---------- */}
        <div className="card" style={{ display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 150px)", minHeight: 420 }}>
          <div className="card-h" style={{ paddingBottom: 12 }}>
            <h3>{tab === "steps" ? `${steps.length} steps` : tab === "messages" ? "Conversation" : `${events.length} events`}</h3>
            <div className="right">
              <div className="seg">
                {(["steps", "messages", "raw"] as const).map((t) => (
                  <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                    {t[0].toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div ref={scroller} className="sel" style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
            {tab === "steps" && (
              <div>
                {steps.map((st) => {
                  const isOpen = openSteps.has(st.id);
                  return (
                    <div key={st.id} className={`step ${isOpen ? "open" : ""}`}>
                      <div
                        className="step-h"
                        onClick={() => setOpenSteps((s) => { const n = new Set(s); n.has(st.id) ? n.delete(st.id) : n.add(st.id); return n; })}
                      >
                        <span className="ic" style={{ color: LANES.find((l) => l.id === st.lane)!.color }}><Icon name={ICON[st.lane]} size={14} /></span>
                        <span className="nm">{st.name.replace(/^mcp__/, "")}</span>
                        <span className="arg">{short(toolArg(st.input), session.cwd)}</span>
                        <span className={`meta ${st.result?.is_error ? "red" : ""}`}>
                          {st.end ? `${fmt.dur(st.end - st.start)}${st.result?.is_error ? " · failed" : ""}` : running ? "running…" : "no result"}
                        </span>
                        <span className="chev"><Icon name="chev" /></span>
                      </div>
                      {isOpen && (
                        <div className="step-b">
                          <div className="code">{JSON.stringify(st.input, null, 2)}</div>
                          {st.result && <div className="code" style={{ marginTop: 8 }}>{st.result.content.slice(0, 12000) || "(no output)"}</div>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!steps.length && <div className="empty">No tool calls yet</div>}
              </div>
            )}

            {tab === "messages" && (
              <div className="msgs">
                {events.map((e) => {
                  const p = e.payload;
                  switch (p.kind) {
                    case "user_prompt":
                      return <div key={e.id} className="msg-user">{p.text}</div>;
                    case "text":
                      return <div key={e.id} className="msg-text"><Markdown>{p.text}</Markdown></div>;
                    case "thinking":
                      return p.text ? <div key={e.id} className="msg-think">{p.text}</div> : null;
                    case "tool_use":
                      return (
                        <div key={e.id} className="msg-tool">
                          <span style={{ color: LANES.find((l) => l.id === laneOf(p.name))!.color, display: "flex" }}><Icon name={ICON[laneOf(p.name)]} size={13} /></span>
                          <b>{p.name.replace(/^mcp__/, "")}</b>
                          <span>{short(toolArg(p.input), session.cwd)}</span>
                        </div>
                      );
                    case "result":
                      return (
                        <div key={e.id} className="msg-tool" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                          <span className={p.ok ? "green" : "red"} style={{ display: "flex" }}><Icon name={p.ok ? "check" : "x"} size={13} /></span>
                          <b>{p.ok ? "Turn complete" : "Turn failed"}</b>
                          <span>
                            {p.cost_usd != null && `${fmt.usd(p.cost_usd)} · `}
                            {p.duration_ms != null && `${fmt.dur(p.duration_ms)} · `}
                            {fmt.tok(p.output)} out · {fmt.tok(p.cache_read)} cached
                            {!p.ok && p.text ? ` · ${p.text}` : ""}
                          </span>
                        </div>
                      );
                    case "stderr":
                      return <div key={e.id} className="msg-err">{p.text}</div>;
                    case "exit":
                      return p.code ? <div key={e.id} className="msg-err">process exited with code {p.code}</div> : null;
                    default:
                      return null;
                  }
                })}
                {running && <div className="msg-tool"><span className="dot running" /> <Shimmer>{summary?.text ? "Working" : "Thinking"}…</Shimmer></div>}
              </div>
            )}

            {tab === "raw" && (
              <div style={{ padding: "0 20px 20px" }}>
                <div className="code" style={{ maxHeight: "none" }}>
                  {events.map((e) => JSON.stringify({ t: e.ts - t0, ...e.payload })).join("\n")}
                </div>
              </div>
            )}
          </div>
          {lastResult?.denials && lastResult.denials.length > 0 && (
            <div style={{ margin: "0 12px", padding: "10px 12px", borderRadius: 10, background: "var(--amber-bg)", color: "var(--amber)", fontSize: 12.5 }}>
              Blocked by permission mode: {[...new Set(lastResult.denials)].join(", ")}. Start a run with "Accept edits" or "Bypass all" if it needs these.
            </div>
          )}
          <div style={{ padding: "10px 12px 12px", borderTop: "1px solid var(--line)" }}>
            <Composer
              value={draft}
              onChange={setDraft}
              onSubmit={send}
              disabled={running}
              placeholder={running ? "Running… stop it or wait to follow up" : session.engine === "claude" ? "Follow up in this session  ⌘↵" : "Codex runs can't be continued yet"}
              right={
                session.engine === "claude" ? (
                  <ModelEffortPicker engine={session.engine} model={fuModel} effort={fuEffort} onModel={setFuModel} onEffort={setFuEffort} />
                ) : null
              }
            />
          </div>
          {err && <div className="err" style={{ padding: "0 16px 12px" }}>{err}</div>}
        </div>

        {/* ---------- right rail ---------- */}
        <div className="stack">
          {todos.length > 0 && (
            <div className="card">
              <div className="card-h">
                <h3>To-dos</h3>
                <div className="right sub">{doneCount} of {todos.length}</div>
              </div>
              <div className="card-b" style={{ paddingTop: 10 }}>
                <div className="meter" style={{ marginTop: 0 }}>
                  <motion.i animate={{ width: `${(doneCount / todos.length) * 100}%` }} transition={spring} style={{ background: "var(--green)" }} />
                </div>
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
              </div>
            </div>
          )}
          <div className="card">
            <div className="card-h">
              <span style={{ color: "var(--orange)", display: "flex" }}><Icon name="spark" size={17} /></span>
              <h3>{modelLabel(session.engine, (model ?? session.model ?? "").replace(/\[.*\]$/, "")) === "Default" ? session.engine : modelLabel(session.engine, (model ?? session.model ?? "").replace(/\[.*\]$/, ""))}</h3>
              <div className="right sub" style={{ fontSize: 12.5 }}>{running ? "Running" : "Final answer"}</div>
            </div>
            <div className="card-b">
              <div className="model-stats">
                <div><div className="l">Duration</div><div className="v">{session.duration_ms ? fmt.dur(session.duration_ms) : "—"}</div></div>
                <div><div className="l">Turns</div><div className="v">{session.turns}</div></div>
                <div><div className="l">Output</div><div className="v"><Num value={session.output_tokens} format={fmt.tok} /></div></div>
                <div><div className="l">Cost</div><div className="v"><Num value={session.cost_usd} format={fmt.usd} /></div></div>
              </div>
              <div className="meter" style={{ height: 6, marginTop: 18 }}>
                <i style={{ width: `${(session.input_tokens + session.cache_write_tokens) / tokAll * 100}%`, background: "var(--blue)" }} />
                <i style={{ width: `${session.cache_read_tokens / tokAll * 100}%`, background: "var(--violet)" }} />
                <i style={{ width: `${session.output_tokens / tokAll * 100}%`, background: "#8e8e93" }} />
              </div>
              <div className="legend" style={{ marginTop: 4 }}>
                <span><i style={{ background: "var(--blue)" }} />Input {fmt.tok(session.input_tokens + session.cache_write_tokens)}</span>
                <span><i style={{ background: "var(--violet)" }} />Cached {fmt.tok(session.cache_read_tokens)}</span>
                <span><i style={{ background: "#8e8e93" }} />Output {fmt.tok(session.output_tokens)}</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h3>Context window</h3>
              <div className="right sub">{fmt.tok(ctxUsed)} of 200k</div>
            </div>
            <div className="card-b ctx">
              <div className="ctx-grid">{ctxCells.map((c, i) => <i key={i} style={c ? { background: c } : undefined} />)}</div>
              <div className="ctx-leg">
                <div><i style={{ background: "var(--violet)" }} />Cached<b>{fmt.tok(lastUsage?.cache_read ?? 0)}</b></div>
                <div><i style={{ background: "var(--blue)" }} />New<b>{fmt.tok((lastUsage?.input ?? 0) + (lastUsage?.cache_write ?? 0))}</b></div>
                <div><i style={{ background: "#8e8e93" }} />Output<b>{fmt.tok(lastUsage?.output ?? 0)}</b></div>
                <div><i style={{ background: "var(--line)", boxShadow: "inset 0 0 0 1px var(--line-2)" }} />Free<b>{fmt.tok(Math.max(0, CTX - ctxUsed))}</b></div>
              </div>
            </div>
            {breakdown.length > 0 && (
              <div className="card-b" style={{ paddingTop: 0 }}>
                <div className="menu-label" style={{ padding: "0 0 8px" }}>What's using it (estimated)</div>
                <div className="cbar">
                  {breakdown.map((r) => <i key={r.label} style={{ width: `${(r.v / (ctxUsed || 1)) * 100}%`, background: r.c }} title={r.label} />)}
                </div>
                <div className="clist">
                  {breakdown.map((r) => (
                    <div key={r.label}><i style={{ background: r.c }} />{r.label}<b>{fmt.tok(Math.round(r.v))}</b></div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {loadout && (loadout.mcp_servers?.length || loadout.plugins?.length || loadout.skills?.length) ? (
            <div className="card">
              <div className="card-h"><h3>Loaded for this run</h3></div>
              <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {!!loadout.mcp_servers?.length && (
                  <div>
                    <div className="menu-label" style={{ padding: "0 0 6px" }}>MCP servers</div>
                    <div className="loadout">
                      {loadout.mcp_servers.map((m) => (
                        <span key={m.name} className={`pill ${m.status === "connected" ? "green" : m.status === "failed" ? "red" : ""}`} title={m.status}>
                          <span className="d" />{m.name.replace(/^plugin:[^:]+:/, "").replace(/^claude_ai_/, "")}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {!!loadout.plugins?.length && (
                  <div>
                    <div className="menu-label" style={{ padding: "0 0 6px" }}>Plugins</div>
                    <div className="loadout">{loadout.plugins.map((p) => <span key={p.name} className="pill">{p.name}</span>)}</div>
                  </div>
                )}
                <div className="sub" style={{ fontSize: 12.5 }}>
                  {loadout.skills?.length ?? 0} skills · {loadout.agents?.length ?? 0} agents{loadout.version ? ` · Claude Code ${loadout.version}` : ""}
                </div>
              </div>
            </div>
          ) : null}

          {brainCalls.length > 0 && (
            <div className="card">
              <div className="card-h"><span style={{ color: "var(--violet)", display: "flex" }}><Icon name="brain" size={16} /></span><h3>Brain receipt</h3><div className="right sub">{brainCalls.length} lookups</div></div>
              <div className="card-b receipt">
                {brainCalls.map((b) => (
                  <div key={b.id}><span className="k">{b.tool}</span><span className="sub">{b.arg || "—"}</span></div>
                ))}
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-h"><h3>Files touched</h3></div>
            <div className="card-b"><Observatory sessionId={session.id} compact /></div>
          </div>

          <div className="card">
            <div className="card-h"><h3>Hooks</h3><div className="right sub">{hooks.length}</div></div>
            <div className="card-b hooks">
              {hooks.slice(0, 12).map((h) => (
                <div key={h.id}>
                  <span className="e">{h.event_name}</span>
                  <span className="sub">{h.tool_name ?? ""}</span>
                  <span className="mute" style={{ marginLeft: "auto" }}>{fmt.ago(h.ts)}</span>
                </div>
              ))}
              {!hooks.length && <div className="mute">Waiting for hook events</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
