// Your agents: Claude Code subagent files (~/.claude/agents or a project's
// .claude/agents). Describe one in a sentence and Claude drafts it, or write it by
// hand. Call one in any chat with @name, or start a run as it. Agents can update
// their own instructions from a chat ("remember to always…").
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, fmt, type Agent } from "../api";
import { Icon } from "./Icon";
import { agentColor, refreshAgents } from "./Composer";
import { itemV, pageV, spring } from "./ui";

const TOOLS: { id: string; note: string }[] = [
  { id: "Read", note: "read files" },
  { id: "Grep", note: "search text" },
  { id: "Glob", note: "find files" },
  { id: "Edit", note: "change files" },
  { id: "Write", note: "create files" },
  { id: "Bash", note: "run commands" },
  { id: "WebFetch", note: "open pages" },
  { id: "WebSearch", note: "search the web" },
  { id: "Agent", note: "use other agents" },
];
const MODELS = [
  { id: "inherit", label: "Same as the chat" },
  { id: "haiku", label: "Haiku · quick" },
  { id: "sonnet", label: "Sonnet · everyday" },
  { id: "opus", label: "Opus · hard thinking" },
  { id: "fable", label: "Fable · most capable" },
];
const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "cyan"];
const blank = (): Agent => ({ name: "", description: "", tools: [], model: "inherit", color: "blue", body: "", scope: "user", path: "" });

export function AgentsView({ cwd, onStarted }: { cwd: string; onStarted: (id: string) => void }) {
  const [list, setList] = useState<Agent[]>([]);
  const [sel, setSel] = useState<string | null>(null); // path, or "" for a new one
  const [a, setA] = useState<Agent>(blank());
  const [desc, setDesc] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [msg, setMsg] = useState("");
  const [tryText, setTryText] = useState("");
  const [q, setQ] = useState("");
  const [dirty, setDirty] = useState(false);

  const load = (keep?: string) =>
    api.listAgents(cwd).then((l) => {
      setList(l);
      refreshAgents();
      const pick = l.find((x) => x.path === (keep ?? sel)) ?? null;
      if (pick) { setA(pick); setSel(pick.path); }
      return l;
    });
  useEffect(() => {
    load().then((l) => { if (sel === null && l[0]) { setSel(l[0].path); setA(l[0]); } else if (!l.length) { setSel(""); setA(blank()); } });
  }, [cwd]);

  const edit = (patch: Partial<Agent>) => { setA((x) => ({ ...x, ...patch })); setDirty(true); };
  const choose = (x: Agent | null) => {
    if (dirty && !confirm("Drop your unsaved changes?")) return;
    setDirty(false); setMsg("");
    setSel(x?.path ?? ""); setA(x ?? blank());
  };

  const draft = async () => {
    if (!desc.trim()) return;
    setDrafting(true); setMsg("");
    try {
      const d = await api.draftAgent(desc);
      setSel("");
      setA({ ...blank(), ...d, tools: Array.isArray(d.tools) ? d.tools : [], scope: a.scope || "user", path: "" });
      setDirty(true);
      setMsg("Drafted. Read it over, change anything, then save.");
    } catch (e) {
      setMsg(String(e));
    } finally {
      setDrafting(false);
    }
  };

  const save = async () => {
    setMsg("");
    try {
      const saved = await api.saveAgent({ ...a, model: a.model === "inherit" ? "" : a.model }, cwd, a.path || null);
      setDirty(false);
      await load(saved.path);
      setMsg(`Saved to ${fmt.short(saved.path)}. It works in Claude Code in the terminal too.`);
    } catch (e) {
      setMsg(String(e));
    }
  };
  const remove = async () => {
    if (!a.path || !confirm(`Delete the ${a.name} agent? This removes ${fmt.short(a.path)}.`)) return;
    await api.deleteAgent(a.path);
    setDirty(false);
    const l = await load("");
    choose(l[0] ?? null);
  };
  const tryIt = async (prompt: string) => {
    if (!a.name || !a.path) return;
    const id = await api.startSession({ engine: "claude", prompt: prompt || `Hi ${a.name}. In two lines: what do you do, and what do you need from me to start?`, cwd, agent: a.name, permissionMode: "acceptEdits" });
    onStarted(id);
  };
  const improve = async () => {
    if (!a.path) return;
    const id = await api.startSession({
      engine: "claude",
      cwd,
      permissionMode: "acceptEdits",
      prompt: `Improve my Claude Code agent defined in ${a.path}. Keep the same name and job. Make the description say clearly what it does and when to use it, keep the tool list as small as the job allows, and make the instructions concrete: role, numbered steps, standards it holds work to, what not to do, and the shape of its report. Show me what you changed and why, in a few lines.`,
    });
    onStarted(id);
  };

  const shown = useMemo(() => list.filter((x) => !q || (x.name + x.description).toLowerCase().includes(q.toLowerCase())), [list, q]);
  const valid = /^[a-z0-9][a-z0-9-]{0,63}$/.test(a.name.trim().toLowerCase().replace(/[ _]/g, "-")) && a.description.trim().length > 0;

  return (
    <motion.div className="agents" variants={pageV} initial="hidden" animate="show">
      <motion.div className="ag-list" variants={itemV}>
        <div className="ag-list-h">
          <b>Agents</b>
          <span className="mute">{list.length}</span>
          <button className="btn sm primary" style={{ marginLeft: "auto" }} onClick={() => choose(null)}><Icon name="plus" size={12} /> New</button>
        </div>
        <label className="search" style={{ margin: "4px 0 8px" }}>
          <Icon name="search" />
          <input placeholder="Find an agent" value={q} onChange={(e) => setQ(e.target.value)} style={{ background: "none", border: 0, outline: "none", width: "100%", color: "var(--text)", padding: 0 }} />
        </label>
        <div className="ag-items">
          {sel === "" && (
            <div className="ag-item on"><span className="agent-dot" style={{ background: agentColor(a.color) }} /><div><b>{a.name || "New agent"}</b><small>Not saved yet</small></div></div>
          )}
          {shown.map((x) => (
            <button key={x.path} className={`ag-item ${sel === x.path ? "on" : ""}`} onClick={() => choose(x)}>
              <span className="agent-dot" style={{ background: agentColor(x.color) }} />
              <div>
                <b>@{x.name}</b>
                <small>{x.description}</small>
              </div>
              <span className="slash-tag">{x.scope === "project" ? "Project" : "Yours"}</span>
            </button>
          ))}
          {!list.length && sel !== "" && <div className="mute" style={{ padding: 10, fontSize: 12.5 }}>No agents yet.</div>}
        </div>
        <div className="ag-hint">Type <b>@</b> in any chat to call one. Start a message with <b>@name</b> to run the whole chat as it.</div>
      </motion.div>

      <motion.div className="ag-edit" variants={itemV}>
        <div className="ag-draft">
          <div className="ag-draft-h"><Icon name="spark" size={14} /> Describe an agent and Claude drafts it</div>
          <div className="ag-draft-row">
            <textarea
              rows={2}
              placeholder="e.g. Reviews my React components for accessibility and suggests fixes, without editing files"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) draft(); }}
            />
            <button className="btn primary" disabled={!desc.trim() || drafting} onClick={draft}>
              {drafting ? <><span className="spin" /> Drafting…</> : "Draft it"}
            </button>
          </div>
        </div>

        <div className="ag-form">
          <div className="ag-row2">
            <label className="field">
              <span>Name</span>
              <div className="ag-name">
                <span className="mute">@</span>
                <input value={a.name} placeholder="code-reviewer" onChange={(e) => edit({ name: e.target.value.toLowerCase().replace(/[ _]/g, "-") })} />
              </div>
            </label>
            <label className="field">
              <span>Model</span>
              <select value={a.model || "inherit"} onChange={(e) => edit({ model: e.target.value })}>
                {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                {a.model && !MODELS.some((m) => m.id === a.model) && <option value={a.model}>{a.model}</option>}
              </select>
            </label>
            <label className="field">
              <span>Saved for</span>
              <select value={a.scope || "user"} onChange={(e) => edit({ scope: e.target.value })}>
                <option value="user">All my projects</option>
                <option value="project">This folder only ({fmt.base(cwd)})</option>
              </select>
            </label>
          </div>

          <label className="field">
            <span>When to use it <em>Claude reads this to decide when to call the agent</em></span>
            <textarea rows={2} value={a.description} placeholder="Reviews code for bugs and style. Use proactively after edits." onChange={(e) => edit({ description: e.target.value })} />
          </label>

          <div className="field">
            <span>Tools <em>{a.tools.length ? `${a.tools.length} picked` : "none picked, so it gets every tool the chat has"}</em></span>
            <div className="ag-tools">
              {TOOLS.map((t) => {
                const on = a.tools.includes(t.id);
                return (
                  <button key={t.id} className={`ag-tool ${on ? "on" : ""}`} onClick={() => edit({ tools: on ? a.tools.filter((x) => x !== t.id) : [...a.tools, t.id] })} title={t.note}>
                    {on && <Icon name="check" size={11} />}{t.id}<small>{t.note}</small>
                  </button>
                );
              })}
              {a.tools.filter((t) => !TOOLS.some((x) => x.id === t)).map((t) => (
                <button key={t} className="ag-tool on" onClick={() => edit({ tools: a.tools.filter((x) => x !== t) })}><Icon name="check" size={11} />{t}</button>
              ))}
            </div>
          </div>

          <div className="field">
            <span>Colour</span>
            <div className="ag-colors">
              {COLORS.map((c) => (
                <button key={c} className={`ag-color ${a.color === c ? "on" : ""}`} style={{ background: agentColor(c) }} onClick={() => edit({ color: c })} title={c} />
              ))}
            </div>
          </div>

          <label className="field grow">
            <span>Instructions <em>its system prompt: role, steps, standards, what it reports back</em></span>
            <textarea className="ag-body mono" value={a.body} placeholder={"You are a …\n\nWhen invoked:\n1. …\n2. …\n\nReport back with …"} onChange={(e) => edit({ body: e.target.value })} />
          </label>

          <div className="ag-actions">
            <button className="btn primary" disabled={!valid || !dirty} onClick={save}><Icon name="check" size={13} /> Save</button>
            {a.path && <button className="btn" onClick={improve} title="Claude rewrites the file to follow how good agents are written"><Icon name="spark" size={13} /> Improve with Claude</button>}
            {a.path && <button className="btn ghost" onClick={() => revealItemInDir(a.path)}><Icon name="folder" size={13} /> Show file</button>}
            {a.path && <button className="icon-btn" title="Delete" onClick={remove}><Icon name="trash" size={14} /></button>}
            <AnimatePresence>{msg && <motion.span className="ag-msg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring}>{msg}</motion.span>}</AnimatePresence>
          </div>

          {a.path && !dirty && (
            <form className="ag-try" onSubmit={(e) => { e.preventDefault(); tryIt(tryText); }}>
              <Icon name="agent" size={14} />
              <input placeholder={`Try @${a.name}: give it a task, or tell it how to change its own instructions`} value={tryText} onChange={(e) => setTryText(e.target.value)} />
              <button className="btn sm primary">Start</button>
            </form>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
