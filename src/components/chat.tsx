// The run's conversation, Claude Code style: your message, then a quiet, collapsible
// block of what the agent did (tools, thinking), then its answer in full contrast.
// Results the tools produced (images, video, pages) are pulled out and always shown.
import { Children, cloneElement, isValidElement, useMemo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnimatePresence, motion } from "motion/react";
import { fmt, type HEvent } from "../api";
import { Icon } from "./Icon";
import { Shimmer } from "./ui";
import { Gallery, ParamChips, outputsOf, paramsOf, type Output, type StepLike } from "./outputs";
import { Ref, isAbsPath, isRelPath, isUrl, linkify } from "./ctx";

type P<K extends HEvent["payload"]["kind"]> = Extract<HEvent["payload"], { kind: K }>;

const HIDDEN = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

export interface Step extends StepLike { start: number; end: number | null; result?: P<"tool_result"> }
type Item =
  | { t: "user"; id: number; text: string }
  | { t: "text"; id: number; text: string; outputs: Output[] }
  | { t: "group"; id: number; steps: Step[]; thinking: string[]; outputs: Output[]; start: number; end: number }
  | { t: "result"; id: number; p: P<"result"> }
  | { t: "err"; id: number; text: string };

export function buildItems(events: HEvent[]): Item[] {
  const results = new Map<string, HEvent>();
  for (const e of events) if (e.payload.kind === "tool_result") results.set(e.payload.tool_use_id, e);
  const items: Item[] = [];
  let g: Extract<Item, { t: "group" }> | null = null;
  const lastGen = { current: null as StepLike | null };
  // Show each result once, the first time it appears (a downloaded copy or a link
  // repeated in the answer doesn't show it again).
  const seen = new Set<string>();
  const fresh = (outs: Output[]) => outs.filter((o) => {
    const k = [o.key, o.target].filter(Boolean);
    if (k.some((x) => seen.has(x))) return false;
    k.forEach((x) => seen.add(x));
    return true;
  });
  const close = () => {
    if (g && (g.steps.length || g.thinking.length)) {
      g.outputs = fresh(outputsOf(g.steps, lastGen));
      items.push(g);
    }
    g = null;
  };
  for (const e of events) {
    const p = e.payload;
    if (p.kind === "tool_use" || p.kind === "thinking") {
      g ??= { t: "group", id: e.id, steps: [], thinking: [], outputs: [], start: e.ts, end: e.ts };
      if (p.kind === "thinking") p.text && g.thinking.push(p.text);
      else if (!HIDDEN.has(p.name)) {
        const r = results.get(p.id);
        g.steps.push({ id: p.id, name: p.name, input: p.input, start: e.ts, end: r ? r.ts : null, result: r?.payload as P<"tool_result"> | undefined });
      }
      g.end = Math.max(g.end, results.get((p as any).id)?.ts ?? e.ts);
      continue;
    }
    if (p.kind === "tool_result") continue;
    if (p.kind === "user_prompt") { close(); items.push({ t: "user", id: e.id, text: p.text }); }
    else if (p.kind === "text") { close(); if (p.text.trim()) items.push({ t: "text", id: e.id, text: p.text, outputs: fresh(textOutputs(p.text)) }); }
    else if (p.kind === "result") { close(); items.push({ t: "result", id: e.id, p }); }
    else if (p.kind === "stderr") { close(); items.push({ t: "err", id: e.id, text: p.text }); }
    else if (p.kind === "exit" && p.code) { close(); items.push({ t: "err", id: e.id, text: `Process exited with code ${p.code}` }); }
  }
  close();
  return items;
}

/** Media links the agent mentions in its answer (e.g. "here's your image: https://…/x.png"). */
function textOutputs(text: string): Output[] {
  return outputsOf([{ id: "t", name: "mcp__text__answer", input: {}, result: { content: text, is_error: false } }], { current: null })
    .filter((o) => o.kind === "image" || o.kind === "video" || o.kind === "audio");
}

// ---------- names and one-line summaries ----------

const VZN: Record<string, string> = {
  ask_user: "Asked you", start_thread: "Started thread", list_threads: "Checked threads", read_thread: "Read thread",
  message_thread: "Messaged thread", stop_thread: "Stopped thread", approve: "Asked to allow",
};
export function toolLabel(name: string) {
  if (name.startsWith("mcp__vzn__")) return VZN[name.slice(10)] ?? name.slice(10);
  if (!name.startsWith("mcp__")) return name;
  const [, server = "", ...rest] = name.split("__");
  const s = server.replace(/^claude_ai_/, "").replace(/^plugin_[^_]+_/, "").replace(/_/g, " ");
  return `${s} · ${rest.join("__").replace(/_/g, " ")}`;
}

function rel(p: string, cwd: string) {
  return p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : fmt.short(p);
}

function argOf(st: Step, cwd: string): ReactNode {
  const i = st.input ?? {};
  if (i.file_path || i.notebook_path) {
    const p = String(i.file_path ?? i.notebook_path);
    return <Ref target={p}>{rel(p, cwd)}</Ref>;
  }
  if (st.name === "Bash") return <code>{String(i.command ?? "").split("\n")[0]}</code>;
  if (i.url) return <Ref target={String(i.url)}>{String(i.url).replace(/^https?:\/\//, "")}</Ref>;
  if (i.pattern) return <code>{String(i.pattern)}{i.path ? ` in ${rel(String(i.path), cwd)}` : ""}</code>;
  if (i.query) return <span>“{String(i.query)}”</span>;
  if (st.name === "Agent" || st.name === "Task") return <span>{i.subagent_type ? <b>@{String(i.subagent_type)} </b> : null}{String(i.description ?? "")}</span>;
  if (st.name === "mcp__vzn__ask_user") return <span>{String(i.question ?? "")}</span>;
  if (st.name === "mcp__vzn__start_thread") return <span><b>{String(i.title ?? "")}</b>{i.model ? <span className="mute"> · {String(i.model)}</span> : null}{i.agent ? <span className="mute"> · @{String(i.agent)}</span> : null}</span>;
  const pr = paramsOf(i);
  const prompt = pr.prompt ?? pr.text ?? pr.title ?? pr.id ?? pr.name;
  if (prompt) return <span>{String(prompt).slice(0, 140)}</span>;
  return <span className="mute">{JSON.stringify(i).slice(0, 120)}</span>;
}

function resultNote(st: Step): string {
  const r = st.result;
  if (!r) return "";
  if (r.is_error) return firstLine(r.content) || "failed";
  const m = r.meta ?? {};
  if ((st.name === "Edit" || st.name === "MultiEdit") && Array.isArray(m.structuredPatch)) {
    let a = 0, d = 0;
    for (const h of m.structuredPatch) for (const l of h.lines ?? []) l[0] === "+" ? a++ : l[0] === "-" ? d++ : 0;
    return `+${a} −${d}`;
  }
  if (st.name === "Write") return m.type === "create" ? "new file" : "rewritten";
  if (st.name === "Read") return r.media?.length ? "image" : m.file?.numLines ? `${m.file.numLines} lines` : "";
  if (st.name === "Bash") {
    const out = String(m.stdout ?? r.content ?? "").trim();
    return out ? `${out.split("\n").length} lines` : "no output";
  }
  if (st.name === "Grep" || st.name === "Glob") {
    const n = r.content.trim() ? r.content.trim().split("\n").length : 0;
    return n ? `${n} result${n > 1 ? "s" : ""}` : "nothing found";
  }
  if (st.name === "mcp__vzn__ask_user") return r.content.replace(/^The user answered:\s*/, "→ ").slice(0, 80);
  if (st.name.startsWith("mcp__vzn__")) return "";
  if (st.name.startsWith("mcp__")) {
    try {
      const j = JSON.parse(r.content);
      const status = j?.status ?? j?.jobs?.[0]?.status ?? j?.state;
      if (status) return String(status);
    } catch {}
  }
  return "";
}
const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.slice(0, 100) ?? "";

function summarize(steps: Step[], thinking: number) {
  const c = { read: new Set<string>(), edit: new Set<string>(), write: new Set<string>(), bash: 0, search: 0, web: 0, agent: 0 };
  const mcp = new Map<string, number>();
  for (const s of steps) {
    const f = String(s.input?.file_path ?? "");
    if (s.name === "Read") c.read.add(f);
    else if (s.name === "Edit" || s.name === "MultiEdit" || s.name === "NotebookEdit") c.edit.add(f);
    else if (s.name === "Write") c.write.add(f);
    else if (s.name === "Bash" || s.name === "BashOutput") c.bash++;
    else if (["Grep", "Glob", "LS", "ToolSearch"].includes(s.name)) c.search++;
    else if (s.name === "WebFetch" || s.name === "WebSearch") c.web++;
    else if (s.name === "Agent" || s.name === "Task") c.agent++;
    else if (s.name === "mcp__vzn__start_thread") mcp.set("threads", (mcp.get("threads") ?? 0) + 1);
    else if (s.name === "mcp__vzn__ask_user") mcp.set("a question", (mcp.get("a question") ?? 0) + 1);
    else if (s.name.startsWith("mcp__vzn__")) continue;
    else if (s.name.startsWith("mcp__")) {
      const sv = toolLabel(s.name).split(" · ")[0];
      mcp.set(sv, (mcp.get(sv) ?? 0) + 1);
    }
  }
  const n = (k: number, one: string, many = one + "s") => `${k} ${k === 1 ? one : many}`;
  const parts: string[] = [];
  if (c.read.size) parts.push(`read ${n(c.read.size, "file")}`);
  if (c.edit.size) parts.push(`edited ${n(c.edit.size, "file")}`);
  if (c.write.size) parts.push(`created ${n(c.write.size, "file")}`);
  if (c.bash) parts.push(`ran ${n(c.bash, "command")}`);
  if (c.search) parts.push(`searched ${c.search === 1 ? "once" : `${c.search} times`}`);
  if (c.web) parts.push(`browsed ${n(c.web, "page")}`);
  if (c.agent) parts.push(`used ${n(c.agent, "subagent")}`);
  for (const [sv, k] of mcp) parts.push(sv === "threads" ? `started ${n(k, "thread")}` : sv === "a question" ? `asked you ${k > 1 ? `${k} questions` : "a question"}` : `used ${sv}${k > 1 ? ` ×${k}` : ""}`);
  if (!parts.length && thinking) parts.push("thought");
  const s = parts.join(", ");
  return s ? s[0].toUpperCase() + s.slice(1) : "Worked";
}

// ---------- markdown with clickable links and paths ----------

function mapText(children: ReactNode): ReactNode {
  return Children.map(children, (c) => {
    if (typeof c === "string") return linkify(c);
    if (isValidElement(c) && (c.type === "strong" || c.type === "em")) return cloneElement(c as any, {}, mapText((c.props as any).children));
    return c;
  });
}

export function Md({ children }: { children: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (href ? <Ref target={href}>{children}</Ref> : <>{children}</>),
        p: ({ children }) => <p>{mapText(children)}</p>,
        li: ({ children }) => <li>{mapText(children)}</li>,
        td: ({ children }) => <td>{mapText(children)}</td>,
        code: ({ className, children }) => {
          const s = String(children ?? "");
          if (!className && !s.includes("\n") && (isAbsPath(s) || isUrl(s) || isRelPath(s))) return <Ref target={s}><code>{s}</code></Ref>;
          return <code className={className}>{children}</code>;
        },
        table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
      }}
    >
      {children}
    </Markdown>
  );
}

// ---------- tool details ----------

function Diff({ st }: { st: Step }) {
  const m = st.result?.meta;
  let lines: string[] = [];
  if (Array.isArray(m?.structuredPatch)) {
    for (const h of m.structuredPatch) {
      lines.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
      lines.push(...(h.lines ?? []));
    }
  } else {
    const edits = st.input?.edits ?? [{ old_string: st.input?.old_string, new_string: st.input?.new_string }];
    for (const e of edits) {
      lines.push(...String(e.old_string ?? "").split("\n").map((l) => `-${l}`));
      lines.push(...String(e.new_string ?? "").split("\n").map((l) => `+${l}`));
    }
  }
  if (lines.length > 400) lines = [...lines.slice(0, 400), ` … ${lines.length - 400} more lines`];
  return (
    <pre className="diff">
      {lines.map((l, i) => (
        <span key={i} className={l.startsWith("@@") ? "hunk" : l[0] === "+" ? "add" : l[0] === "-" ? "del" : ""}>{l || " "}</span>
      ))}
    </pre>
  );
}

function Detail({ st, cwd }: { st: Step; cwd: string }) {
  const r = st.result;
  const i = st.input ?? {};
  const m = r?.meta ?? {};
  const body = r?.content ?? "";
  if (r?.is_error) return <pre className="out err">{body.slice(0, 6000)}</pre>;
  switch (st.name) {
    case "Edit":
    case "MultiEdit":
      return <Diff st={st} />;
    case "Write":
      return <pre className="out code">{String(i.content ?? "").split("\n").slice(0, 60).join("\n")}{String(i.content ?? "").split("\n").length > 60 ? "\n…" : ""}</pre>;
    case "Bash": {
      const out = [m.stdout, m.stderr].filter(Boolean).join("\n") || body;
      return (
        <pre className="out term">
          <span className="cmd">$ {String(i.command ?? "")}</span>
          {"\n"}
          {linkify(out.slice(-8000) || "(no output)")}
        </pre>
      );
    }
    case "Read":
      if (r?.media?.length) return <div className="mute">Image shown below.</div>;
      return <pre className="out code">{String(m.file?.content ?? body).split("\n").slice(0, 30).join("\n")}</pre>;
    case "Grep":
    case "Glob":
      return (
        <div className="out list">
          {body.split("\n").filter(Boolean).slice(0, 60).map((l, k) => {
            const path = l.split(":")[0];
            return <div key={k}>{isAbsPath(path) ? <><Ref target={path}>{rel(path, cwd)}</Ref>{l.slice(path.length)}</> : l}</div>;
          })}
        </div>
      );
    case "WebFetch":
    case "WebSearch":
    case "Agent":
    case "Task":
      return <div className="out md msg-text"><Md>{body.slice(0, 12000)}</Md></div>;
  }
  if (st.name.startsWith("mcp__")) {
    const pr = paramsOf(i);
    let pretty = body;
    try { pretty = JSON.stringify(JSON.parse(body), null, 2); } catch {}
    return (
      <div className="mcp-detail">
        {pr.prompt ? <div className="lb-prompt">{String(pr.prompt)}</div> : null}
        <ParamChips params={pr} max={14} />
        <details>
          <summary>Request and response</summary>
          <pre className="out code">{JSON.stringify(i, null, 2)}</pre>
          <pre className="out code">{linkify(pretty.slice(0, 12000))}</pre>
        </details>
      </div>
    );
  }
  return (
    <div>
      <pre className="out code">{JSON.stringify(i, null, 2).slice(0, 4000)}</pre>
      {body && <pre className="out">{linkify(body.slice(0, 6000))}</pre>}
    </div>
  );
}

function ToolRow({ st, cwd, live }: { st: Step; cwd: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  const state = st.result ? (st.result.is_error ? "err" : "ok") : live ? "run" : "none";
  return (
    <div className={`trow ${open ? "open" : ""} ${state}`}>
      <div className="trow-h" onClick={() => setOpen(!open)}>
        <span className={`tdot ${state}`} />
        <span className="tname">{toolLabel(st.name)}</span>
        <span className="targ">{argOf(st, cwd)}</span>
        <span className="tnote">{state === "run" ? <Shimmer>running</Shimmer> : resultNote(st)}</span>
        <Icon name="chev" size={11} className="tchev" />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="trow-b" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }}>
            <Detail st={st} cwd={cwd} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Group({ g, cwd, live }: { g: Extract<Item, { t: "group" }>; cwd: string; live: boolean }) {
  const [userOpen, setOpen] = useState<boolean | null>(null);
  const open = userOpen ?? live;
  const current = live ? [...g.steps].reverse().find((s) => !s.result) : null;
  const errs = g.steps.filter((s) => s.result?.is_error).length;
  return (
    <div className="act">
      <div className="act-h" onClick={() => setOpen(!open)}>
        <Icon name="chev" size={11} className={`act-chev ${open ? "on" : ""}`} />
        {live ? (
          <Shimmer>{current ? `${toolLabel(current.name)}…` : "Thinking…"}</Shimmer>
        ) : (
          <span>{summarize(g.steps, g.thinking.length)}</span>
        )}
        {errs > 0 && <span className="act-err">{errs} failed</span>}
        {!live && g.end > g.start && <span className="act-time">{fmt.dur(g.end - g.start)}</span>}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="act-b" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            {g.thinking.length > 0 && (
              <details className="think">
                <summary>Thinking</summary>
                <div>{g.thinking.join("\n\n")}</div>
              </details>
            )}
            {g.steps.map((s) => <ToolRow key={s.id} st={s} cwd={cwd} live={live} />)}
          </motion.div>
        )}
      </AnimatePresence>
      <Gallery items={g.outputs} />
    </div>
  );
}

export function Chat({ events, cwd, running, waitingLabel }: { events: HEvent[]; cwd: string; running: boolean; waitingLabel?: string }) {
  const items = useMemo(() => buildItems(events), [events]);
  const last = items[items.length - 1];
  return (
    <div className="chat">
      {items.map((it) => {
        switch (it.t) {
          case "user":
            return <motion.div key={it.id} className="c-user" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>{linkify(it.text)}</motion.div>;
          case "group":
            return <Group key={it.id} g={it} cwd={cwd} live={running && it === last} />;
          case "text":
            return (
              <motion.div key={it.id} className="c-text msg-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <Md>{it.text}</Md>
                <Gallery items={it.outputs} />
              </motion.div>
            );
          case "result":
            return (
              <div key={it.id} className={`c-done ${it.p.ok ? "" : "bad"}`}>
                <span>{it.p.ok ? "Done" : "Turn failed"}</span>
                {it.p.duration_ms != null && <span>{fmt.dur(it.p.duration_ms)}</span>}
                {it.p.cost_usd != null && <span>{fmt.usd(it.p.cost_usd)}</span>}
                <span>{fmt.tok(it.p.output)} out</span>
                {!it.p.ok && it.p.text && <span className="red">{it.p.text}</span>}
                {it.p.denials?.length ? <span className="amber">blocked: {[...new Set(it.p.denials)].join(", ")}</span> : null}
              </div>
            );
          case "err":
            return <div key={it.id} className="c-err">{it.text}</div>;
        }
      })}
      {running && last?.t !== "group" && (
        <div className="act"><div className="act-h"><span className="dot running" /> <Shimmer>{waitingLabel ?? "Thinking…"}</Shimmer></div></div>
      )}
      {!items.length && !running && <div className="empty">Nothing here yet.</div>}
    </div>
  );
}
