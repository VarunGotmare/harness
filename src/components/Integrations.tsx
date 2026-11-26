// Plugins and MCP servers. Installed plugins are managed through the claude CLI
// itself (`claude plugin enable/disable`); plugin folders and extra MCP servers
// are VZN's own and get passed to every run with --plugin-dir and --mcp-config.
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, fmt, type Loadout, type McpHealth, type PluginInfo } from "../api";
import { Icon } from "./Icon";
import { Switch, itemV, pageV } from "./ui";

const MCP_EXAMPLE = `{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] }
  }
}`;

export function Integrations({ cwd }: { cwd: string }) {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [pErr, setPErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [dirs, setDirs] = useState<{ path: string; on: boolean }[]>([]);
  const [loadout, setLoadout] = useState<Loadout | null>(null);
  const [health, setHealth] = useState<McpHealth[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [mcp, setMcp] = useState("");
  const [mcpMsg, setMcpMsg] = useState("");

  const loadPlugins = () => api.plugins().then(setPlugins).catch((e) => { setPErr(String(e)); setPlugins([]); });
  useEffect(() => {
    loadPlugins();
    api.lastLoadout().then(setLoadout).catch(() => {});
    api.uiGet("plugin_dirs").then((r) => r && setDirs(JSON.parse(r))).catch(() => {});
    api.uiGet("mcp_extra").then((r) => setMcp(r ?? "")).catch(() => {});
  }, []);

  const toggle = async (p: PluginInfo, on: boolean) => {
    setBusy(p.id);
    setPlugins((all) => all?.map((x) => (x.id === p.id ? { ...x, enabled: on } : x)) ?? null);
    try {
      await api.pluginToggle(p.id, on);
    } catch (e) {
      setPErr(String(e));
    }
    await loadPlugins();
    setBusy(null);
  };

  const saveDirs = (next: { path: string; on: boolean }[]) => {
    setDirs(next);
    api.uiSet("plugin_dirs", JSON.stringify(next)).catch(() => {});
  };
  const addDir = async () => {
    const d = await open({ directory: true, multiple: false });
    if (typeof d === "string" && !dirs.some((x) => x.path === d)) saveDirs([...dirs, { path: d, on: true }]);
  };

  const check = async () => {
    setChecking(true);
    try {
      setHealth(await api.mcpHealth(cwd));
    } catch (e) {
      setHealth([]);
      setMcpMsg(String(e));
    }
    setChecking(false);
  };

  const saveMcp = async () => {
    setMcpMsg("");
    try {
      await api.uiSet("mcp_extra", mcp);
      setMcpMsg(mcp.trim() ? "Saved. New runs load these servers." : "Cleared.");
    } catch (e) {
      setMcpMsg(String(e));
    }
  };

  const servers = health
    ? health.map((h) => ({ name: h.name, status: h.ok ? "connected" : h.status, ok: h.ok, target: h.target }))
    : (loadout?.mcp_servers ?? []).map((m) => ({ name: m.name, status: m.status, ok: m.status === "connected", target: m.source ?? "" }));

  return (
    <motion.div className="pad" variants={pageV} initial="hidden" animate="show">
      <motion.div className="cols" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }} variants={itemV}>
        <div className="card">
          <div className="card-h">
            <Icon name="layers" /><h3>Installed plugins</h3>
            <div className="right sub">{plugins ? `${plugins.filter((p) => p.enabled).length} of ${plugins.length} on` : ""}</div>
          </div>
          <div style={{ marginTop: 12 }}>
            {!plugins && <div className="int-row"><span className="shimmer">Asking Claude Code…</span></div>}
            <AnimatePresence initial={false}>
              {plugins?.map((p, i) => (
                <motion.div key={p.id} className="int-row" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="n">{p.id.split("@")[0]}</div>
                    <div className="d">{p.id.split("@")[1] ?? ""}{p.version && p.version !== "unknown" ? ` · v${p.version}` : ""}{p.scope ? ` · ${p.scope}` : ""}</div>
                  </div>
                  {busy === p.id && <span className="spin" style={{ color: "var(--mute)" }} />}
                  <Switch on={p.enabled} onChange={(v) => toggle(p, v)} />
                </motion.div>
              ))}
            </AnimatePresence>
            {plugins && !plugins.length && <div className="empty">No plugins installed. Add some with <span className="mono">claude plugin install</span>.</div>}
            {pErr && <div className="err" style={{ padding: "0 20px 14px" }}>{pErr}</div>}
          </div>
        </div>

        <div className="card">
          <div className="card-h">
            <Icon name="plug" /><h3>MCP servers</h3>
            <div className="right">
              <button className="btn sm" onClick={check} disabled={checking}>
                {checking ? <><span className="spin" /> Checking…</> : <><Icon name="refresh" size={13} /> Health check</>}
              </button>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            {servers.map((s) => (
              <div key={s.name} className="int-row">
                <span className={`dot ${s.ok ? "done" : s.status === "failed" || /fail|×/.test(s.status) ? "error" : "stopped"}`} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="n">{s.name.replace(/^plugin:[^:]+:/, "").replace(/^claude_ai_/, "")}</div>
                  <div className="d">{s.target || s.name}</div>
                </div>
                <span className={`pill ${s.ok ? "green" : /fail|×/.test(s.status) ? "red" : ""}`}>{s.ok ? "connected" : s.status.replace(/^[✓×!⏸]\s*/, "").slice(0, 40) || "unknown"}</span>
              </div>
            ))}
            {!servers.length && <div className="empty">{health ? "No MCP servers configured." : "Run a session or a health check to see your MCP servers."}</div>}
            {!health && servers.length > 0 && <div className="mute" style={{ padding: "8px 20px 14px", fontSize: 12 }}>As loaded by your last run. Health check connects to each one.</div>}
          </div>
        </div>
      </motion.div>

      <motion.div className="cols" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }} variants={itemV}>
        <div className="card">
          <div className="card-h">
            <Icon name="folder" /><h3>Plugin folders</h3><span className="sub">loaded into every run</span>
            <div className="right"><button className="btn sm" onClick={addDir}><Icon name="plus" size={13} /> Add folder</button></div>
          </div>
          <div style={{ marginTop: 12 }}>
            {dirs.map((d) => (
              <div key={d.path} className="int-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="n">{fmt.base(d.path)}</div>
                  <div className="d">{fmt.short(d.path)}</div>
                </div>
                <button className="btn ghost sm" onClick={() => saveDirs(dirs.filter((x) => x.path !== d.path))}><Icon name="trash" size={13} /></button>
                <Switch on={d.on} onChange={(v) => saveDirs(dirs.map((x) => (x.path === d.path ? { ...x, on: v } : x)))} />
              </div>
            ))}
            {!dirs.length && <div className="empty" style={{ padding: "26px 20px" }}>Point VZN at plugins you're building or ones you don't want installed globally. They load with <span className="mono">--plugin-dir</span>.</div>}
          </div>
        </div>

        <div className="card">
          <div className="card-h"><Icon name="bolt" /><h3>Extra MCP servers</h3><span className="sub">VZN runs only</span></div>
          <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <textarea className="input mono" style={{ minHeight: 150, resize: "vertical" }} value={mcp} placeholder={MCP_EXAMPLE} onChange={(e) => setMcp(e.target.value)} spellCheck={false} />
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button className="btn primary sm" onClick={saveMcp}>Save</button>
              {!mcp && <button className="btn sm" onClick={() => setMcp(MCP_EXAMPLE)}>Use example</button>}
              <span className="sub" style={{ fontSize: 12 }}>{mcpMsg || "Same format as .mcp.json. Passed with --mcp-config."}</span>
            </div>
          </div>
        </div>
      </motion.div>

      {loadout && (loadout.skills?.length || loadout.agents?.length) ? (
        <motion.div className="card" variants={itemV}>
          <div className="card-h"><Icon name="spark" /><h3>Skills and agents</h3><span className="sub">from your last run</span></div>
          <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="loadout">{(loadout.skills ?? []).map((s) => <span key={s} className="pill">{s}</span>)}</div>
            <div className="loadout">{(loadout.agents ?? []).map((s) => <span key={s} className="tag">{s}</span>)}</div>
          </div>
        </motion.div>
      ) : null}
    </motion.div>
  );
}
