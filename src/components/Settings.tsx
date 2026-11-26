import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type EngineInfo, type Settings } from "../api";

const FIELDS: { key: keyof Settings; label: string; hint: string; dir?: boolean }[] = [
  { key: "default_cwd", label: "Default project folder", hint: "Where new sessions start", dir: true },
  { key: "brain_dir", label: "Brain folder", hint: "Local clone of your second-brain repo, for search", dir: true },
  { key: "brain_mcp_server", label: "Brain MCP server name", hint: "As Claude Code names it. Default claude_ai_Second_Brain" },
  { key: "claude_path", label: "claude binary", hint: "Leave empty to auto-detect" },
  { key: "codex_path", label: "codex binary", hint: "Leave empty to auto-detect" },
  { key: "default_model", label: "Default model", hint: "e.g. opus, sonnet. Empty = CLI default" },
  { key: "default_permission_mode", label: "Default permission mode", hint: "default, acceptEdits, plan, bypassPermissions" },
];

export function SettingsView({ info, onSaved }: { info: EngineInfo | null; onSaved: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.settings().then(setS);
  }, []);

  if (!s) return null;

  const save = async () => {
    await api.saveSettings(s);
    setMsg("Saved");
    onSaved();
    setTimeout(() => setMsg(""), 1500);
  };

  return (
    <div className="settings">
      <div className="caps">Settings</div>
      <h2>Wiring</h2>
      <div className="grid">
        {FIELDS.map((f) => (
          <Row key={f.key} label={f.label} hint={f.hint}>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input" value={s[f.key]} onChange={(e) => setS({ ...s, [f.key]: e.target.value })} />
              {f.dir && (
                <button
                  className="btn"
                  onClick={async () => {
                    const d = await open({ directory: true });
                    if (typeof d === "string") setS({ ...s, [f.key]: d });
                  }}
                >
                  Pick
                </button>
              )}
            </div>
          </Row>
        ))}
        <div />
        <div className="row" style={{ marginTop: 0 }}>
          <button className="btn primary" onClick={save}>Save</button>
          <span className="mono lime">{msg}</span>
        </div>
      </div>

      <div className="caps" style={{ marginTop: 40 }}>Engines</div>
      <div className="grid" style={{ marginTop: 12 }}>
        <Row label="Claude Code" hint={info?.claude.path ?? "not found"}>
          <span className="mono">{info?.claude.version ?? "—"}</span>
        </Row>
        <Row label="Codex CLI" hint={info?.codex.path ?? "not found"}>
          <span className="mono">{info?.codex.version ?? "—"}</span>
        </Row>
        <Row label="Collector" hint="Hooks and OpenTelemetry are posted here">
          <span className="mono">http://127.0.0.1:{info?.collectorPort}</span>
        </Row>
      </div>

      <div className="hint" style={{ maxWidth: 760 }}>
        Want interactive sessions in your terminal tracked too? Add these to your shell profile and every `claude` you
        run sends telemetry here:
        <br />
        CLAUDE_CODE_ENABLE_TELEMETRY=1 OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
        OTEL_EXPORTER_OTLP_PROTOCOL=http/json OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:{info?.collectorPort}
      </div>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <>
      <div>
        <div>{label}</div>
        <div className="mono faint" style={{ wordBreak: "break-all" }}>{hint}</div>
      </div>
      <div>{children}</div>
    </>
  );
}
