import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, fmt } from "../api";

const MODES = [
  { id: "default", label: "Ask (read-only)" },
  { id: "acceptEdits", label: "Accept edits" },
  { id: "plan", label: "Plan only" },
  { id: "bypassPermissions", label: "Bypass all (careful)" },
];

export function NewSession({ onStarted }: { onStarted: (id: string) => void }) {
  const [prompt, setPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [engine, setEngine] = useState<"claude" | "codex">("claude");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState("acceptEdits");
  const [taste, setTaste] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
    api.settings().then((s) => {
      if (s.default_model) setModel(s.default_model);
      if (s.default_permission_mode) setMode(s.default_permission_mode);
      if (s.default_cwd) setCwd(s.default_cwd);
      else api.engineInfo().then((i) => setCwd((c) => c || i.home));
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
      });
      onStarted(id);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="compose-page">
      <div className="caps">New session</div>
      <h2>
        What are we <em>building</em>?
      </h2>
      <textarea
        ref={ref}
        className="big-input"
        placeholder="Describe the task. ⌘↵ to launch."
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) start();
        }}
      />
      <div className="row">
        <div className="seg">
          <button className={engine === "claude" ? "on" : ""} onClick={() => setEngine("claude")}>
            Claude Code
          </button>
          <button className={engine === "codex" ? "on" : ""} onClick={() => setEngine("codex")}>
            Codex <span className="caps" style={{ fontSize: 8 }}>exp</span>
          </button>
        </div>
        <button className="btn" onClick={pick} title={cwd}>
          ▢ {cwd ? fmt.short(cwd) : "Pick folder"}
        </button>
        <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ width: 150 }}
          placeholder="model (default)"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
      </div>
      <div className="row">
        <div
          className={`toggle ${taste && engine === "claude" ? "on" : ""}`}
          onClick={() => setTaste(!taste)}
          title="Tells Claude to read your Second Brain taste profile and briefing before design work"
        >
          <span className="box" />
          Use my taste <span className="caps">second brain</span>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn primary" disabled={busy || !prompt.trim() || !cwd} onClick={start}>
          {busy ? "Launching…" : "Launch ↵"}
        </button>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="hint">
        Runs the official CLI on your machine (claude -p, stream-json) under your own login.
        <br />
        Every message, tool call, hook and OTel metric lands in a local SQLite file.
      </div>
    </div>
  );
}
