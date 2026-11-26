import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, fmt } from "../api";
import { Icon } from "./Icon";
import { ModelPicker, EffortPicker } from "./ModelPicker";

const MODES = [
  { id: "auto", label: "Auto mode" },
  { id: "acceptEdits", label: "Accept edits" },
  { id: "plan", label: "Plan only" },
  { id: "dontAsk", label: "Don't ask (deny prompts)" },
  { id: "default", label: "CLI default" },
  { id: "bypassPermissions", label: "Bypass all (careful)" },
];

export function NewSession({ onStarted }: { onStarted: (id: string) => void }) {
  const [prompt, setPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [engine, setEngine] = useState<"claude" | "codex">("claude");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState("auto");
  const [taste, setTaste] = useState(true);
  const [tasks, setTasks] = useState(true);
  const [effort, setEffort] = useState("");
  const [claudeOk, setClaudeOk] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
    api.settings().then((s) => {
      if (s.default_model) setModel(s.default_model);
      if (s.default_permission_mode) setMode(s.default_permission_mode);
      if (s.default_cwd) setCwd(s.default_cwd);
    });
    api.engineInfo().then((i) => {
      setClaudeOk(!!i.claude.version);
      setCwd((c) => c || i.home);
    });
  }, []);

  const pick = async () => {
    const dir = await open({ directory: true, multiple: false, defaultPath: cwd || undefined });
    if (typeof dir === "string") setCwd(dir);
  };

  const start = async () => {
    if (!prompt.trim() || !cwd) return;
    setBusy(true);
    setErr("");
    try {
      const id = await api.startSession({
        engine,
        prompt,
        cwd,
        model: model || undefined,
        permissionMode: mode === "default" ? undefined : mode,
        useTaste: taste,
        effort: effort || undefined,
        useTasks: tasks,
      });
      onStarted(id);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="compose">
      <h1>What are we building?</h1>
      <div className="sub">Runs the official Claude Code CLI on your machine, under your own login.</div>
      {!claudeOk && (
        <div className="card" style={{ padding: "12px 16px", borderColor: "rgba(240,163,58,0.4)", background: "var(--amber-bg)", marginTop: 18 }}>
          <b className="amber">Claude Code isn't installed or VZN can't find it.</b>
          <div className="sub" style={{ marginTop: 4 }}>
            Install it with <span className="mono sel">curl -fsSL https://claude.ai/install.sh | bash</span>, run <span className="mono">claude</span> once to sign in, then restart VZN. Or set its path in Settings.
          </div>
        </div>
      )}
      <div className="card">
        <textarea
          ref={ref}
          placeholder="Describe the task…  ⌘↵ to launch"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) start();
          }}
        />
        <div className="bar">
          <div className="seg">
            <button className={engine === "claude" ? "on" : ""} onClick={() => { setEngine("claude"); setModel(""); setEffort(""); }}>Claude Code</button>
            <button className={engine === "codex" ? "on" : ""} onClick={() => { setEngine("codex"); setModel(""); setEffort(""); }}>Codex <span className="mute">beta</span></button>
          </div>
          <button className="btn" onClick={pick} title={cwd}>
            <Icon name="folder" /> {cwd ? fmt.short(cwd) : "Pick folder"}
          </button>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <ModelPicker key={engine} engine={engine} value={model} onChange={setModel} />
          <EffortPicker engine={engine} value={effort} onChange={setEffort} />
        </div>
        <div className="bar" style={{ borderTop: 0, paddingTop: 0 }}>
          <div className={`toggle ${tasks ? "on" : ""}`} onClick={() => setTasks(!tasks)} title="Shows the agent's to-do list live beside the run">
            <span className="sw" /> Live to-dos
          </div>
          <div
            className={`toggle ${taste && engine === "claude" ? "on" : ""}`}
            onClick={() => setTaste(!taste)}
            title="Tells Claude to read your Second Brain taste profile and briefing before design work"
          >
            <span className="sw" /> Use my taste
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn primary" disabled={busy || !prompt.trim() || !cwd} onClick={start}>
            {busy ? "Launching…" : "Launch"}
          </button>
        </div>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="hint">
        Every message, tool call, hook and OpenTelemetry metric is saved to a local SQLite file. Nothing leaves your machine except what Claude Code itself sends.
      </div>
    </div>
  );
}
