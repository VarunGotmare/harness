// Thin typed wrapper over the Rust commands and live events.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Status = "running" | "done" | "error" | "stopped";

export interface Session {
  id: string;
  engine: "claude" | "codex" | string;
  engine_session_id: string | null;
  title: string;
  cwd: string;
  model: string | null;
  permission_mode: string | null;
  status: Status;
  created_at: number;
  updated_at: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  turns: number;
  duration_ms: number;
  project_id: string | null;
  parent_id?: string | null;
  kind?: "run" | "orchestrator" | "imported" | string;
  agent?: string | null;
}

export interface Ask { id: string; session_id: string; tool_name: string; input: any; tool_use_id?: string; ts: number; gone?: boolean }
export interface Agent { name: string; description: string; tools: string[]; model: string; color: string; body: string; scope: string; path: string }
export interface SlashCmd { name: string; description: string; kind: string }
export interface CityStat { cwd: string; project_id: string | null; runs: number; running: number; last: number; cost: number; edits: number; writes: number; files: number; tools: number }

export type Payload =
  | { kind: "user_prompt"; text: string }
  | { kind: "init"; engine_session_id: string; model?: string; cwd?: string; tools: string[]; extras?: Loadout }
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool_use"; id: string; name: string; input: any }
  | { kind: "tool_result"; tool_use_id: string; content: string; is_error: boolean; media?: Media[]; meta?: any }
  | {
      kind: "result";
      ok: boolean;
      text?: string;
      cost_usd?: number;
      duration_ms?: number;
      turns?: number;
      input: number;
      output: number;
      cache_read: number;
      cache_write: number;
      denials?: string[];
    }
  | { kind: "usage"; message_id: string; input: number; output: number; cache_read: number; cache_write: number }
  | { kind: "summary"; text: string; category?: string; needs_action?: string }
  | { kind: "stderr"; text: string }
  | { kind: "exit"; code: number | null }
  | { kind: "raw"; value: any };

/** An image (or other file) a tool returned inline; saved to disk by the app. */
export interface Media { kind: string; mime?: string; path?: string; data?: string }

export interface HEvent {
  id: number;
  session_id: string;
  ts: number;
  kind: Payload["kind"];
  payload: Payload;
}

export interface FileStat {
  path: string;
  reads: number;
  edits: number;
  writes: number;
  last_ts: number;
}

export interface Hook {
  id: number;
  session_id: string | null;
  ts: number;
  event_name: string | null;
  tool_name: string | null;
}

export interface Totals {
  sessions: number;
  running: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  files_touched: number;
  hook_events: number;
  otel_points: number;
  cost_today_usd: number;
}

export interface Settings {
  claude_path: string;
  codex_path: string;
  default_cwd: string;
  brain_dir: string;
  brain_mcp_server: string;
  brain_repo: string;
  default_model: string;
  default_permission_mode: string;
}

export interface EngineInfo {
  claude: { path: string | null; version: string | null };
  codex: { path: string | null; version: string | null };
  collectorPort: number;
  running: number;
  home: string;
}

export interface PlanLimits {
  five_hour?: number;
  five_hour_resets?: number;
  seven_day?: number;
  seven_day_resets?: number;
  status?: string;
}

export interface BrainHit {
  path: string;
  title: string;
  kind: string;
  snippet: string;
}

export interface Loadout {
  mcp_servers?: { name: string; status: string; source?: string }[] | null;
  plugins?: { name: string; path?: string; source?: string; version?: string }[] | null;
  skills?: string[] | null;
  agents?: string[] | null;
  version?: string | null;
}

export interface Project {
  id: string;
  name: string;
  cwd: string;
  instructions: string;
  color: string;
  notes: string[];
  created_at: number;
}

export interface DirEntry { name: string; path: string; dir: boolean; size: number; modified: number; heavy: boolean }
export type FileBody =
  | { kind: "text"; size: number; truncated: boolean; text: string }
  | { kind: "image"; size: number; data: string }
  | { kind: "binary"; size: number };

export interface PluginInfo { id: string; version?: string; scope?: string; enabled: boolean; installPath?: string }
export interface McpHealth { name: string; target: string; status: string; ok: boolean }

export interface Mistake {
  kind: "tool_error" | "denied" | "turn_failed";
  session_id: string;
  ts: number;
  tool: string | null;
  input?: any;
  error: string;
  title: string;
  cwd: string;
  project_id: string | null;
}

export interface BrainNode { id: string; slug: string; title: string; kind: string; tags: string; topic: string }
export interface BrainUse { session_id: string; ts: number; tool: string; input: any; title: string }

export type UiKey = "theme" | "plugin_dirs" | "mcp_extra" | "ledger_dismissed" | "composer_prefs" | "browser_url";

export const api = {
  startSession: (args: {
    engine: string;
    prompt: string;
    cwd: string;
    model?: string;
    permissionMode?: string;
    useTaste?: boolean;
    effort?: string;
    useTasks?: boolean;
    projectId?: string;
    agent?: string;
    kind?: string;
  }) => invoke<string>("start_session", { args }),
  listAsks: () => invoke<Ask[]>("list_asks"),
  answerAsk: (id: string, reply: any) => invoke<void>("answer_ask", { id, reply }),
  listAgents: (cwd?: string | null) => invoke<Agent[]>("list_agents", { cwd: cwd ?? null }),
  saveAgent: (agent: Agent, cwd?: string | null, previous?: string | null) => invoke<Agent>("save_agent", { agent, cwd: cwd ?? null, previous: previous ?? null }),
  deleteAgent: (path: string) => invoke<void>("delete_agent", { path }),
  draftAgent: (description: string) => invoke<Partial<Agent>>("draft_agent", { description }),
  listCommands: (cwd?: string | null) => invoke<SlashCmd[]>("list_commands", { cwd: cwd ?? null }),
  importClaude: () => invoke<{ imported: number; updated: number; skipped: number }>("import_claude"),
  cityStats: () => invoke<CityStat[]>("city_stats"),
  setSessionProject: (sessionId: string, projectId: string | null) => invoke<void>("set_session_project", { sessionId, projectId }),
  projects: () => invoke<Project[]>("list_projects"),
  saveProject: (project: Partial<Project>) =>
    invoke<Project>("save_project", { project: { id: "", instructions: "", color: "", notes: [], created_at: 0, ...project } }),
  deleteProject: (id: string) => invoke<void>("delete_project", { id }),
  listDir: (path: string) => invoke<DirEntry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<FileBody>("read_file", { path }),
  ptyOpen: (cwd: string, cols: number, rows: number) => invoke<string>("pty_open", { cwd, cols, rows }),
  ptyWrite: (id: string, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyClose: (id: string) => invoke<void>("pty_close", { id }),
  plugins: () => invoke<PluginInfo[]>("plugin_list"),
  pluginToggle: (id: string, enable: boolean) => invoke<string>("plugin_toggle", { id, enable }),
  mcpHealth: (cwd?: string) => invoke<McpHealth[]>("mcp_health", { cwd: cwd ?? null }),
  lastLoadout: () => invoke<Loadout | null>("last_loadout"),
  ledger: () => invoke<Mistake[]>("ledger"),
  brainGraph: () => invoke<{ nodes: BrainNode[]; edges: [string, string][] }>("brain_graph"),
  brainUsage: () => invoke<BrainUse[]>("brain_usage"),
  startDictation: () => invoke<void>("start_dictation"),
  uiGet: (key: UiKey) => invoke<string | null>("ui_get", { key }),
  uiSet: (key: UiKey, value: string) => invoke<void>("ui_set", { key, value }),
  followUp: (sessionId: string, prompt: string, model?: string, effort?: string) =>
    invoke<void>("follow_up", { sessionId, prompt, model: model || null, effort: effort || null }),
  stop: (sessionId: string) => invoke<void>("stop_session", { sessionId }),
  remove: (sessionId: string) => invoke<void>("delete_session", { sessionId }),
  sessions: () => invoke<Session[]>("list_sessions"),
  events: (sessionId: string) => invoke<HEvent[]>("get_events", { sessionId }),
  fileStats: (sessionId?: string | null) => invoke<FileStat[]>("file_stats", { sessionId: sessionId ?? null }),
  hooks: () => invoke<Hook[]>("recent_hooks"),
  totals: () => invoke<Totals>("totals"),
  daily: (days: number) => invoke<{ day: number; cost: number; tokens: number; sessions: number }[]>("daily", { days }),
  settings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Partial<Settings>) => invoke<void>("save_settings", { settings }),
  engineInfo: () => invoke<EngineInfo>("engine_info"),
  activity: (days: number) => invoke<{ day: number; sessions: number; tools: number; files: number }[]>("activity", { days }),
  planLimits: () => invoke<{ ts: number; limits: PlanLimits } | null>("plan_limits"),
  brainReindex: () => invoke<number>("brain_reindex"),
  brainSearch: (query: string) => invoke<{ count: number; hits: BrainHit[] }>("brain_search", { query }),
  brainNote: (path: string) => invoke<string>("brain_note", { path }),
  brainSync: () => invoke<{ count: number; dir: string; repo: string; updated: boolean; warning?: string | null; at: number }>("brain_sync"),
  saveUrl: (src: string, name?: string) => invoke<string>("save_url", { src, name: name ?? null }),
  frameOk: (url: string) => invoke<boolean>("frame_ok", { url }),
  brainAction: (action: "capture" | "brief" | "log", text: string, sessionId?: string) =>
    invoke<string>("brain_action", { action, text, sessionId: sessionId ?? null }),
};

export const on = {
  event: (cb: (e: HEvent) => void): Promise<UnlistenFn> => listen<HEvent>("harness://event", (e) => cb(e.payload)),
  session: (cb: (s: Session) => void): Promise<UnlistenFn> => listen<Session>("harness://session", (e) => cb(e.payload)),
  touch: (cb: (t: { session_id: string; path: string; tool: string; ts: number }) => void): Promise<UnlistenFn> =>
    listen("harness://touch", (e) => cb(e.payload as any)),
  hook: (cb: (h: Hook) => void): Promise<UnlistenFn> => listen<Hook>("harness://hook", (e) => cb(e.payload)),
  limits: (cb: (l: PlanLimits) => void): Promise<UnlistenFn> => listen<PlanLimits>("harness://limits", (e) => cb(e.payload)),
  otel: (cb: () => void): Promise<UnlistenFn> => listen("harness://otel", () => cb()),
  ask: (cb: (a: Ask) => void): Promise<UnlistenFn> => listen<Ask>("harness://ask", (e) => cb(e.payload)),
  imported: (cb: (r: { imported: number; updated: number }) => void): Promise<UnlistenFn> => listen("harness://imported", (e) => cb(e.payload as any)),
  importProgress: (cb: (r: { done: number; total: number }) => void): Promise<UnlistenFn> => listen("harness://import", (e) => cb(e.payload as any)),
  pty: (cb: (p: { id: string; data?: string; exit?: boolean }) => void): Promise<UnlistenFn> =>
    listen("harness://pty", (e) => cb(e.payload as any)),
};

export const fmt = {
  usd: (n: number) => (n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(n < 1 ? 3 : 2)}`),
  tok: (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`),
  ago: (ts: number) => {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return `${Math.floor(s)}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
  },
  dur: (ms: number) => (ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`),
  until: (unixSec?: number) => {
    if (!unixSec) return "";
    const m = Math.max(0, (unixSec * 1000 - Date.now()) / 60000);
    return m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
  },
  short: (p: string) => p.replace(/^\/(Users|home)\/[^/]+/, "~"),
  base: (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p,
  bytes: (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kB` : `${n} B`),
};
