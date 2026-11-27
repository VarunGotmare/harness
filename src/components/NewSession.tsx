import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { motion, AnimatePresence } from "motion/react";
import { api, fmt, type Project, type Session } from "../api";
import { Icon } from "./Icon";
import { ModelEffortPicker } from "./ModelPicker";
import { Composer, agentsFor, splitAgent } from "./Composer";
import { Popover, Switch, itemV, pageV } from "./ui";

export const MODES = [
  { id: "auto", label: "Auto", note: "Claude decides what's safe to run" },
  { id: "acceptEdits", label: "Accept edits", note: "Edits files without asking" },
  { id: "plan", label: "Plan only", note: "Reads and plans, changes nothing" },
  { id: "dontAsk", label: "Don't ask", note: "Anything that needs approval is denied" },
  { id: "default", label: "CLI default", note: "Whatever your Claude Code settings say" },
  { id: "bypassPermissions", label: "Bypass all", note: "No checks at all. Careful" },
];

interface Prefs { engine: "claude" | "codex"; model: string; effort: string; mode: string; tasks: boolean; taste: boolean; orchestrate: boolean }
const DEF: Prefs = { engine: "claude", model: "", effort: "", mode: "auto", tasks: true, taste: true, orchestrate: false };

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late?" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function NewSession({
  onStarted,
  projects,
  projectId,
  setProjectId,
  sessions,
  onOpen,
}: {
  onStarted: (id: string) => void;
  projects: Project[];
  projectId: string | null;
  setProjectId: (id: string | null) => void;
  sessions: Session[];
  onOpen: (id: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [p, setP] = useState<Prefs>(DEF);
  const [claudeOk, setClaudeOk] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const project = projects.find((x) => x.id === projectId) ?? null;

  useEffect(() => {
    Promise.all([api.settings(), api.uiGet("composer_prefs").catch(() => null), api.engineInfo()]).then(([s, raw, i]) => {
      const saved = raw ? JSON.parse(raw) : {};
      setP({ ...DEF, model: s.default_model || "", mode: s.default_permission_mode || "auto", ...saved });
      setCwd((c) => c || s.default_cwd || i.home);
      setClaudeOk(!!i.claude.version);
    });
  }, []);
  useEffect(() => {
    if (project) setCwd(project.cwd);
  }, [project?.id]);

  const set = (patch: Partial<Prefs>) => {
    setP((old) => {
      const next = { ...old, ...patch };
      api.uiSet("composer_prefs", JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const pick = async () => {
    const dir = await open({ directory: true, multiple: false, defaultPath: cwd || undefined });
    if (typeof dir === "string") setCwd(dir);
  };

  const start = async () => {
    if (!prompt.trim() || !cwd) return;
    setBusy(true);
    setErr("");
    try {
      const names = p.engine === "claude" ? (await agentsFor(cwd)).map((a) => a.name) : [];
      const { agent, prompt: text } = splitAgent(prompt, names);
      const id = await api.startSession({
        engine: p.engine,
        prompt: text,
        agent: agent ?? undefined,
        kind: p.orchestrate && p.engine === "claude" ? "orchestrator" : undefined,
        cwd,
        model: p.model || undefined,
        permissionMode: p.mode === "default" ? undefined : p.mode,
        useTaste: p.taste,
        effort: p.effort || undefined,
        useTasks: p.tasks,
        projectId: project?.id,
      });
      onStarted(id);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const mode = MODES.find((m) => m.id === p.mode) ?? MODES[0];
  const recent = sessions.filter((s) => !project || s.project_id === project.id).slice(0, 3);

  return (
    <motion.div className="home" variants={pageV} initial="hidden" animate="show">
      <motion.div className="home-glow" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1] }} />
      <motion.h1 variants={itemV}>
        {project ? <><span className="mute">{greeting()}.</span> {project.name}?</> : <>{greeting()}<span className="mute">. What are we building?</span></>}
      </motion.h1>

      <AnimatePresence>
        {!claudeOk && (
          <motion.div className="banner amber" variants={itemV} exit={{ opacity: 0, height: 0 }}>
            <Icon name="alert" />
            <div>
              <b>VZN can't find Claude Code.</b> Install it with <span className="mono sel">curl -fsSL https://claude.ai/install.sh | bash</span>, run <span className="mono">claude</span> once to sign in, then restart VZN.
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div variants={itemV} style={{ width: "100%" }}>
        <Composer
          big
          autoFocus
          value={prompt}
          onChange={setPrompt}
          onSubmit={start}
          busy={busy}
          cwd={cwd}
          placeholder={p.orchestrate ? "What should this project get done? The main chat plans it and starts threads…" : "Describe the task…  / for commands, @ for agents"}
          left={
            <>
              <Popover
                width={290}
                trigger={(o, t) => (
                  <button className={`icon-btn ${o ? "on" : ""}`} onClick={t} title="Options">
                    <Icon name="plus" size={16} className={o ? "rot45" : ""} />
                  </button>
                )}
              >
                <div className="menu">
                  <div className="menu-label">This run</div>
                  <label className="menu-item">
                    <div><div>Live to-dos</div><div className="menu-note">Show the agent's plan beside the run</div></div>
                    <Switch on={p.tasks} onChange={(v) => set({ tasks: v })} />
                  </label>
                  <label className={`menu-item ${p.engine !== "claude" ? "dim" : ""}`}>
                    <div><div>Main chat (orchestrator)</div><div className="menu-note">Plans the work and runs threads, each with its own model</div></div>
                    <Switch on={p.orchestrate} onChange={(v) => set({ orchestrate: v })} />
                  </label>
                  <label className={`menu-item ${p.engine !== "claude" ? "dim" : ""}`}>
                    <div><div>Use my taste</div><div className="menu-note">Reads your Second Brain taste before design work</div></div>
                    <Switch on={p.taste} onChange={(v) => set({ taste: v })} />
                  </label>
                  <div className="menu-label">Project</div>
                  <button className={`menu-item ${!project ? "on" : ""}`} onClick={() => setProjectId(null)}>
                    <div>No project</div>
                    {!project && <Icon name="check" size={14} />}
                  </button>
                  {projects.map((pr) => (
                    <button key={pr.id} className={`menu-item ${project?.id === pr.id ? "on" : ""}`} onClick={() => setProjectId(pr.id)}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <span className="proj-dot" style={{ background: pr.color || "var(--accent)" }} />
                        {pr.name}
                      </div>
                      {project?.id === pr.id && <Icon name="check" size={14} />}
                    </button>
                  ))}
                </div>
              </Popover>
              {p.orchestrate && p.engine === "claude" && (
                <button className="chip on" onClick={() => set({ orchestrate: false })} title="Main chat: plans and runs threads. Click to turn off">
                  <Icon name="spark" size={13} />
                  <span>Main chat</span>
                </button>
              )}
              <button className="chip" onClick={pick} title={cwd}>
                <Icon name="folder" size={13} />
                <span>{cwd ? fmt.base(cwd) : "Pick folder"}</span>
              </button>
              <Popover
                width={280}
                trigger={(o, t) => (
                  <button className={`chip ${o ? "on" : ""} ${p.mode === "bypassPermissions" ? "warn" : ""}`} onClick={t} title="Permission mode">
                    <Icon name="bolt" size={13} />
                    <span>{mode.label}</span>
                  </button>
                )}
              >
                {(close) => (
                  <div className="menu">
                    <div className="menu-label">Permissions</div>
                    {MODES.map((m) => (
                      <button key={m.id} className={`menu-item ${p.mode === m.id ? "on" : ""}`} onClick={() => { set({ mode: m.id }); close(); }}>
                        <div><div>{m.label}</div><div className="menu-note">{m.note}</div></div>
                        {p.mode === m.id && <Icon name="check" size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
            </>
          }
          right={
            <ModelEffortPicker
              engine={p.engine}
              model={p.model}
              effort={p.effort}
              onModel={(model) => set({ model })}
              onEffort={(effort) => set({ effort })}
              onEngine={(engine) => set({ engine, model: "", effort: "" })}
            />
          }
        />
      </motion.div>
      {err && <div className="err">{err}</div>}

      {recent.length > 0 && (
        <motion.div className="home-recent" variants={itemV}>
          <div className="home-recent-h">Jump back in</div>
          <div className="home-recent-list">
            {recent.map((s) => (
              <motion.button key={s.id} className="recent" onClick={() => onOpen(s.id)} whileHover={{ y: -2 }} transition={{ duration: 0.15 }}>
                <span className={`dot ${s.status}`} />
                <span className="t">{s.title}</span>
                <span className="mute">{fmt.base(s.cwd)} · {fmt.ago(s.updated_at)}</span>
              </motion.button>
            ))}
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
