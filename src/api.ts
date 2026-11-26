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
}

export type Payload =
  | { kind: "user_prompt"; text: string }
  | { kind: "init"; engine_session_id: string; model?: string; cwd?: string; tools: string[] }
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool_use"; id: string; name: string; input: any }
  | { kind: "tool_result"; tool_use_id: string; content: string; is_error: boolean }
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
  }) => invoke<string>("start_session", { args }),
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
};
