mod brain;
mod collector;
mod db;
mod engine;
mod paths;
mod runner;

use db::Db;
use engine::RunRequest;
use runner::Runner;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Manager, State};

pub struct AppState {
    db: Db,
    runner: Arc<Runner>,
}

type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartArgs {
    engine: String,
    prompt: String,
    cwd: String,
    model: Option<String>,
    permission_mode: Option<String>,
    use_taste: Option<bool>,
    effort: Option<String>,
    use_tasks: Option<bool>,
}

fn brain_tools(db: &Db) -> Vec<String> {
    let server = db::get_setting(&db.lock().unwrap(), "brain_mcp_server")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "claude_ai_Second_Brain".into());
    vec![format!("mcp__{server}")]
}

#[tauri::command]
fn start_session(state: State<AppState>, args: StartArgs) -> Res<String> {
    let taste = args.use_taste.unwrap_or(false) && args.engine == "claude";
    let req = RunRequest {
        cwd: args.cwd,
        model: args.model,
        permission_mode: args.permission_mode,
        resume: None,
        append_system_prompt: taste.then(|| brain::TASTE_PROMPT.to_string()),
        allowed_tools: if taste { brain_tools(&state.db) } else { vec![] },
        effort: args.effort,
        tasks: args.use_tasks.unwrap_or(true),
    };
    state.runner.start(&args.engine, &args.prompt, None, req).map_err(e)
}

#[tauri::command]
fn follow_up(state: State<AppState>, session_id: String, prompt: String, model: Option<String>, effort: Option<String>) -> Res<()> {
    state.runner.follow_up(&session_id, &prompt, vec![], model, effort).map_err(e)
}

#[tauri::command]
fn stop_session(state: State<AppState>, session_id: String) -> Res<()> {
    state.runner.stop(&session_id).map_err(e)
}

#[tauri::command]
fn delete_session(state: State<AppState>, session_id: String) -> Res<()> {
    let c = state.db.lock().unwrap();
    for t in ["events", "hook_events", "file_touches"] {
        c.execute(&format!("DELETE FROM {t} WHERE session_id = ?1"), [&session_id]).map_err(e)?;
    }
    c.execute("DELETE FROM sessions WHERE id = ?1", [&session_id]).map_err(e)?;
    Ok(())
}

#[tauri::command]
fn list_sessions(state: State<AppState>) -> Res<Vec<db::SessionRow>> {
    db::list_sessions(&state.db.lock().unwrap()).map_err(e)
}

#[tauri::command]
fn get_events(state: State<AppState>, session_id: String) -> Res<Vec<db::EventRow>> {
    db::events_for(&state.db.lock().unwrap(), &session_id).map_err(e)
}

#[tauri::command]
fn file_stats(state: State<AppState>, session_id: Option<String>) -> Res<Vec<db::FileStat>> {
    db::file_stats(&state.db.lock().unwrap(), session_id.as_deref()).map_err(e)
}

#[tauri::command]
fn recent_hooks(state: State<AppState>) -> Res<Vec<db::HookRow>> {
    db::recent_hooks(&state.db.lock().unwrap(), 60).map_err(e)
}

#[tauri::command]
fn totals(state: State<AppState>) -> Res<db::Totals> {
    db::totals(&state.db.lock().unwrap()).map_err(e)
}

/// Daily cost and token totals for the last N days (sparkline data).
#[tauri::command]
fn daily(state: State<AppState>, days: i64) -> Res<Vec<Value>> {
    let c = state.db.lock().unwrap();
    let mut st = c
        .prepare(
            "SELECT (created_at / 86400000) AS d, SUM(cost_usd), SUM(input_tokens + output_tokens), COUNT(*)
             FROM sessions WHERE created_at >= ?1 GROUP BY d ORDER BY d",
        )
        .map_err(e)?;
    let since = db::now_ms() - days * 86_400_000;
    let rows = st
        .query_map([since], |r| {
            Ok(json!({ "day": r.get::<_, i64>(0)?, "cost": r.get::<_, f64>(1)?, "tokens": r.get::<_, i64>(2)?, "sessions": r.get::<_, i64>(3)? }))
        })
        .map_err(e)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(e)
}

/// Per-day activity for the heatmap: sessions started, tool calls and files touched.
#[tauri::command]
fn activity(state: State<AppState>, days: i64) -> Res<Vec<Value>> {
    let c = state.db.lock().unwrap();
    let since = db::now_ms() - days * 86_400_000;
    let mut st = c
        .prepare(
            "SELECT d, SUM(s), SUM(t), SUM(f) FROM (
                SELECT created_at / 86400000 AS d, 1 AS s, 0 AS t, 0 AS f FROM sessions WHERE created_at >= ?1
                UNION ALL SELECT ts / 86400000, 0, 1, 0 FROM events WHERE kind = 'tool_use' AND ts >= ?1
                UNION ALL SELECT ts / 86400000, 0, 0, 1 FROM file_touches WHERE ts >= ?1
             ) GROUP BY d ORDER BY d",
        )
        .map_err(e)?;
    let rows = st
        .query_map([since], |r| {
            Ok(json!({ "day": r.get::<_, i64>(0)?, "sessions": r.get::<_, i64>(1)?, "tools": r.get::<_, i64>(2)?, "files": r.get::<_, i64>(3)? }))
        })
        .map_err(e)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(e)
}

const SETTING_KEYS: &[&str] = &[
    "claude_path",
    "codex_path",
    "default_cwd",
    "brain_dir",
    "brain_mcp_server",
    "default_model",
    "default_permission_mode",
];

#[tauri::command]
fn get_settings(state: State<AppState>) -> Res<Value> {
    let c = state.db.lock().unwrap();
    let mut m = serde_json::Map::new();
    for k in SETTING_KEYS {
        m.insert((*k).into(), json!(db::get_setting(&c, k).unwrap_or_default()));
    }
    Ok(Value::Object(m))
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: Value) -> Res<()> {
    let c = state.db.lock().unwrap();
    for k in SETTING_KEYS {
        if let Some(v) = settings.get(*k).and_then(|v| v.as_str()) {
            db::set_setting(&c, k, v).map_err(e)?;
        }
    }
    Ok(())
}

#[tauri::command]
fn engine_info(state: State<AppState>) -> Res<Value> {
    Ok(json!({
        "claude": { "path": paths::resolve_binary(&state.db, "claude"), "version": paths::version_of(&state.db, "claude") },
        "codex": { "path": paths::resolve_binary(&state.db, "codex"), "version": paths::version_of(&state.db, "codex") },
        "collectorPort": state.runner.port,
        "running": state.runner.running_count(),
        "home": std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default(),
    }))
}

/// Last plan-usage windows seen in any Claude stream (5-hour and 7-day).
#[tauri::command]
fn plan_limits(state: State<AppState>) -> Res<Value> {
    Ok(db::get_setting(&state.db.lock().unwrap(), "plan_limits")
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null))
}

#[tauri::command]
fn brain_reindex(state: State<AppState>) -> Res<usize> {
    let dir = db::get_setting(&state.db.lock().unwrap(), "brain_dir").unwrap_or_default();
    if dir.trim().is_empty() {
        return Err("Set your local second-brain folder in Settings first.".into());
    }
    brain::reindex(&state.db, &dir).map_err(e)
}

#[tauri::command]
fn brain_search(state: State<AppState>, query: String) -> Res<Value> {
    Ok(json!({ "count": brain::count(&state.db), "hits": brain::search(&state.db, &query).map_err(e)? }))
}

#[tauri::command]
fn brain_note(state: State<AppState>, path: String) -> Res<String> {
    brain::note(&state.db, &path).map_err(e)
}

/// Agent-driven brain actions. They run as ordinary Claude Code sessions with
/// the Second Brain connector pre-approved, so they show up in the harness too.
#[tauri::command]
fn brain_action(state: State<AppState>, action: String, text: String, session_id: Option<String>) -> Res<String> {
    let tools = brain_tools(&state.db);
    if action == "log" {
        let sid = session_id.ok_or("pick a session to log")?;
        state.runner.follow_up(&sid, brain::LOG_PROMPT, tools, None, None).map_err(e)?;
        return Ok(sid);
    }
    let (prompt, title) = match action.as_str() {
        "capture" => (brain::capture_prompt(&text), format!("Brain · capture · {}", text.chars().take(40).collect::<String>())),
        "brief" => (brain::brief_prompt(&text), format!("Brain · brief · {}", text.chars().take(40).collect::<String>())),
        _ => return Err(format!("unknown brain action {action}")),
    };
    let (cwd, brain_dir) = {
        let c = state.db.lock().unwrap();
        (db::get_setting(&c, "default_cwd"), db::get_setting(&c, "brain_dir"))
    };
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_else(|_| ".".into());
    let cwd = brain_dir
        .filter(|d| std::path::Path::new(d).is_dir())
        .or(cwd.filter(|d| std::path::Path::new(d).is_dir()))
        .unwrap_or(home);
    let req = RunRequest {
        cwd,
        model: None,
        permission_mode: None,
        resume: None,
        append_system_prompt: None,
        allowed_tools: tools,
        effort: None,
        tasks: false,
    };
    state.runner.start("claude", &prompt, Some(title), req).map_err(e)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    paths::adopt_login_shell_path();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = db::open(&dir.join("harness.db"))?;
            // Anything left "running" from a previous launch is gone now.
            db.lock()
                .unwrap()
                .execute("UPDATE sessions SET status = 'stopped' WHERE status = 'running'", [])?;
            let port = collector::start(app.handle().clone(), db.clone(), 47821);
            let hooks_path = dir.join("hooks.settings.json");
            std::fs::write(&hooks_path, serde_json::to_string_pretty(&collector::hooks_settings(port))?)?;
            let runner = Arc::new(Runner::new(db.clone(), app.handle().clone(), port, hooks_path));
            // E2E smoke test hook (debug builds only): HARNESS_E2E_PROMPT + HARNESS_E2E_CWD
            #[cfg(debug_assertions)]
            if let (Ok(p), Ok(cwd)) = (std::env::var("HARNESS_E2E_PROMPT"), std::env::var("HARNESS_E2E_CWD")) {
                let req = RunRequest { cwd, model: None, permission_mode: Some("acceptEdits".into()), resume: None, append_system_prompt: None, allowed_tools: vec![], effort: None, tasks: true };
                let _ = runner.start("claude", &p, None, req);
            }
            app.manage(AppState { db, runner });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_session,
            follow_up,
            stop_session,
            delete_session,
            list_sessions,
            get_events,
            file_stats,
            recent_hooks,
            totals,
            daily,
            activity,
            get_settings,
            save_settings,
            engine_info,
            plan_limits,
            brain_reindex,
            brain_search,
            brain_note,
            brain_action
        ])
        .build(tauri::generate_context!())
        .expect("error while building VZN")
        .run(|app, event| {
            // Don't leave agents running in the background after you quit.
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    state.runner.stop_all();
                }
            }
        });
}
