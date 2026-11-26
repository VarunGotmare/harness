import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import { api, on, fmt, type HEvent, type Session, type Hook } from "../api";
import { Observatory } from "./Observatory";

type ToolPair = { use: Extract<HEvent["payload"], { kind: "tool_use" }>; result?: Extract<HEvent["payload"], { kind: "tool_result" }> };

const READS = new Set(["Read", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "NotebookRead"]);
const WRITES = new Set(["Write"]);

function toolArg(name: string, input: any): string {
  if (!input || typeof input !== "object") return "";
  return (
    input.file_path ??
    input.notebook_path ??
    input.command ??
    input.pattern ??
    input.url ??
    input.query ??
    input.description ??
    input.prompt ??
    JSON.stringify(input)
  )
    .toString()
    .split("\n")[0];
}

export function SessionView({ session }: { session: Session }) {
  const [events, setEvents] = useState<HEvent[]>([]);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    api.events(session.id).then(setEvents);
    api.hooks().then((h) => setHooks(h.filter((x) => x.session_id === session.id)));
    const subs = [
      on.event((e) => {
        if (e.session_id === session.id) setEvents((p) => (p.some((x) => x.id === e.id) ? p : [...p, e]));
      }),
      on.hook((h) => {
        if (h.session_id === session.id) setHooks((p) => [h, ...p].slice(0, 60));
      }),
    ];
    return () => subs.forEach((s) => s.then((u) => u()));
  }, [session.id]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [events]);

  // Pair tool calls with their results so each renders as one row.
  const items = useMemo(() => {
    const results = new Map<string, ToolPair["result"]>();
    for (const e of events) if (e.payload.kind === "tool_result") results.set(e.payload.tool_use_id, e.payload);
    return events.filter((e) => !["tool_result", "init", "raw", "usage"].includes(e.kind)).map((e) => ({
      e,
      result: e.payload.kind === "tool_use" ? results.get(e.payload.id) : undefined,
    }));
  }, [events]);

  const running = session.status === "running";
  const summary = [...events].reverse().find((e) => e.payload.kind === "summary")?.payload as
    | { text: string; needs_action?: string }
    | undefined;

  const send = async () => {
    if (!draft.trim()) return;
    setErr("");
    try {
      await api.followUp(session.id, draft);
      setDraft("");
      stick.current = true;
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

  const totalTok = session.input_tokens + session.output_tokens + session.cache_read_tokens + session.cache_write_tokens || 1;
  const toolCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) if (e.payload.kind === "tool_use") m.set(e.payload.name, (m.get(e.payload.name) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [events]);
  const maxTool = Math.max(1, ...toolCounts.map((t) => t[1]));

  return (
    <div className="session">
      <div className="convo">
        <div className="shead">
          <div className="meta" style={{ marginBottom: 8 }}>
            <span className={`st ${session.status}`} />
            <span className="caps">{session.status}</span>
            <span className="chip lime">{session.engine}</span>
            {session.model && <span className="chip">{session.model}</span>}
            {session.permission_mode && <span className="chip">{session.permission_mode}</span>}
            <span className="mono faint" title={session.cwd}>{fmt.short(session.cwd)}</span>
          </div>
          <h2>{session.title}</h2>
          {summary?.text && (
            <div className="summary">
              {summary.text}
              {summary.needs_action && <span className="lime"> · needs you: {summary.needs_action}</span>}
            </div>
          )}
          <div className="meta mono mute">
            <span>{fmt.usd(session.cost_usd)}</span>
            <span>{fmt.tok(session.input_tokens + session.output_tokens)} tok</span>
            <span>{session.turns} turns</span>
            {session.duration_ms > 0 && <span>{fmt.dur(session.duration_ms)}</span>}
            {session.engine_session_id && <span className="faint">{session.engine_session_id.slice(0, 8)}</span>}
          </div>
        </div>

        <div
          className="stream sel"
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {items.map(({ e, result }) => {
            const p = e.payload;
            switch (p.kind) {
              case "user_prompt":
                return <div key={e.id} className="msg-user">{p.text}</div>;
              case "text":
                return (
                  <div key={e.id} className="msg-text">
                    <Markdown>{p.text}</Markdown>
                  </div>
                );
              case "thinking":
                return p.text ? <div key={e.id} className="thinking">{p.text}</div> : null;
              case "tool_use": {
                const isOpen = open.has(p.id);
                const cls = READS.has(p.name) ? "read" : WRITES.has(p.name) ? "write" : "";
                return (
                  <div key={e.id} className="tool">
                    <div
                      className="tool-head"
                      onClick={() =>
                        setOpen((s) => {
                          const n = new Set(s);
                          n.has(p.id) ? n.delete(p.id) : n.add(p.id);
                          return n;
                        })
                      }
                    >
                      <span className={`nm ${cls}`}>{p.name.replace(/^mcp__/, "⌁ ")}</span>
                      <span className="arg">{toolArg(p.name, p.input)}</span>
                      {result ? (
                        result.is_error ? <span className="bad">✕ error</span> : <span className="ok">✓</span>
                      ) : running ? (
                        <span className="st running" />
                      ) : null}
                    </div>
                    {isOpen && (
                      <div className="tool-body">
                        {JSON.stringify(p.input, null, 2)}
                        {result && "\n\n── result ──\n" + result.content.slice(0, 8000)}
                      </div>
                    )}
                  </div>
                );
              }
              case "result":
                return (
                  <div key={e.id} className="result-line">
                    <span className={p.ok ? "lime" : ""} style={!p.ok ? { color: "var(--red)" } : undefined}>
                      {p.ok ? "■ turn complete" : "■ failed"}
                    </span>
                    {p.cost_usd != null && <span><b>{fmt.usd(p.cost_usd)}</b></span>}
                    {p.duration_ms != null && <span>{fmt.dur(p.duration_ms)}</span>}
                    <span>{fmt.tok(p.input)} in · {fmt.tok(p.output)} out · {fmt.tok(p.cache_read)} cached</span>
                    {!p.ok && p.text && <span>{p.text}</span>}
                  </div>
                );
              case "stderr":
                return <div key={e.id} className="stderr">{p.text}</div>;
              case "exit":
                return p.code && p.code !== 0 ? (
                  <div key={e.id} className="stderr">process exited with code {p.code}</div>
                ) : null;
              default:
                return null;
            }
          })}
          {running && (
            <div className="mono mute" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="st running" /> working…
            </div>
          )}
        </div>

        <div className="composer">
          <textarea
            placeholder={running ? "Running… stop it or wait to follow up" : "Follow up in this session. ⌘↵ to send"}
            value={draft}
            disabled={running}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
            }}
          />
          {running ? (
            <button className="btn danger" onClick={() => api.stop(session.id)}>Stop</button>
          ) : (
            <button className="btn primary" disabled={!draft.trim()} onClick={send}>Send</button>
          )}
        </div>
        {err && <div className="err" style={{ padding: "0 18px 10px" }}>{err}</div>}
      </div>

      <div className="rail">
        <section>
          <h4 className="caps">Tokens</h4>
          <Bar label="input" v={session.input_tokens} total={totalTok} />
          <Bar label="output" v={session.output_tokens} total={totalTok} cls="orange" />
          <Bar label="cache read" v={session.cache_read_tokens} total={totalTok} cls="peri" />
          <Bar label="cache write" v={session.cache_write_tokens} total={totalTok} cls="peri" />
        </section>
        <section>
          <h4 className="caps">Files touched</h4>
          <Observatory sessionId={session.id} compact />
        </section>
        <section>
          <h4 className="caps">Tools</h4>
          {toolCounts.length ? (
            toolCounts.map(([n, c]) => <Bar key={n} label={n.replace(/^mcp__/, "⌁ ")} v={c} total={maxTool} raw />)
          ) : (
            <div className="mono faint">No tool calls yet</div>
          )}
        </section>
        <section>
          <h4 className="caps">Hooks</h4>
          <div className="ticker">
            {hooks.slice(0, 14).map((h) => (
              <div key={h.id}>
                <span className="e">{h.event_name}</span>
                <span className="mute">{h.tool_name ?? ""}</span>
                <span className="faint" style={{ marginLeft: "auto" }}>{fmt.ago(h.ts)}</span>
              </div>
            ))}
            {!hooks.length && <div className="faint">Waiting for hook events</div>}
          </div>
        </section>
        <section>
          <h4 className="caps">Second brain</h4>
          <button className="btn" style={{ width: "100%" }} disabled={running || session.engine !== "claude"} onClick={logToBrain}>
            Log this session to my brain
          </button>
          <div className="mono faint" style={{ marginTop: 8 }}>Resumes this session and asks Claude to file it with log_project.</div>
        </section>
        <section>
          <button
            className="btn sm danger"
            disabled={running}
            onClick={async () => {
              if (confirm("Delete this session from the harness? (Claude's own transcript stays.)")) {
                await api.remove(session.id);
                location.reload();
              }
            }}
          >
            Delete session
          </button>
        </section>
      </div>
    </div>
  );
}

function Bar({ label, v, total, cls, raw }: { label: string; v: number; total: number; cls?: string; raw?: boolean }) {
  return (
    <div>
      <div className="kv">
        <span className="mute">{label}</span>
        <span>{raw ? v : fmt.tok(v)}</span>
      </div>
      <div className={`bar ${cls ?? ""}`}>
        <i style={{ width: `${Math.min(100, (v / total) * 100)}%` }} />
      </div>
    </div>
  );
}
