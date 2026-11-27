mod agents;
mod brain;
mod import;
mod mcp;
mod collector;
mod db;
mod engine;
mod extra;
mod paths;
mod pty;
mod runner;

use db::Db;
use engine::RunRequest;
use runner::Runner;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

pub struct AppState {
    db: Db,
    runner: Arc<Runner>,
    ptys: pty::Ptys,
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
    project_id: Option<String>,
    /// Run as one of your agents (`--agent`).
    agent: Option<String>,
    /// "orchestrator" for a project's main chat.
    kind: Option<String>,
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
    let project = args.project_id.as_deref().and_then(|p| extra::get_project(&state.db, p));
    let mut sys = vec![];
    if taste {
        sys.push(brain::TASTE_PROMPT.to_string());
    }
    if let Some(p) = &project {
        let block = extra::project_prompt(&state.db, p);
        if !block.trim().is_empty() {
            sys.push(block);
        }
    }
    // Default to the 1M-context Opus unless you picked something (Yuvraj's ask).
    let model = args.model.filter(|m| !m.is_empty()).or_else(|| {
        Some(db::get_setting(&state.db.lock().unwrap(), "default_model").filter(|m| !m.trim().is_empty()).unwrap_or_else(|| "opus[1m]".into()))
    });
    let req = RunRequest {
        cwd: args.cwd,
        model,
        permission_mode: args.permission_mode,
        resume: None,
        append_system_prompt: (!sys.is_empty()).then(|| sys.join("\n\n")),
        allowed_tools: if taste { brain_tools(&state.db) } else { vec![] },
        effort: args.effort,
        tasks: args.use_tasks.unwrap_or(true),
        agent: args.agent.filter(|a| !a.is_empty()),
        ..Default::default()
    };
    let kind = match args.kind.as_deref() { Some("orchestrator") => "orchestrator", _ => "run" };
    let id = state
        .runner
        .start_with(&args.engine, &args.prompt, None, req, None, project.as_ref().map(|p| p.id.clone()), kind)
        .map_err(e)?;
    if let Some(p) = project {
        let _ = state.db.lock().unwrap().execute("UPDATE sessions SET project_id = ?1 WHERE id = ?2", [&p.id, &id]);
    }
    Ok(id)
}

#[tauri::command]
fn set_session_project(state: State<AppState>, session_id: String, project_id: Option<String>) -> Res<()> {
    state.db.lock().unwrap().execute("UPDATE sessions SET project_id = ?1 WHERE id = ?2", rusqlite::params![project_id, session_id]).map_err(e)?;
    Ok(())
}

// ----- projects
#[tauri::command]
fn list_projects(state: State<AppState>) -> Res<Vec<extra::Project>> {
    extra::list_projects(&state.db).map_err(e)
}
#[tauri::command]
fn save_project(state: State<AppState>, project: extra::Project) -> Res<extra::Project> {
    extra::save_project(&state.db, project).map_err(e)
}
#[tauri::command]
fn delete_project(state: State<AppState>, id: String) -> Res<()> {
    extra::delete_project(&state.db, &id).map_err(e)
}

// ----- files
#[tauri::command]
fn list_dir(path: String) -> Res<Vec<Value>> {
    extra::list_dir(&path).map_err(e)
}
#[tauri::command]
fn read_file(path: String) -> Res<Value> {
    extra::read_file(&path).map_err(e)
}

// ----- terminals
#[tauri::command]
fn pty_open(app: tauri::AppHandle, state: State<AppState>, cwd: String, cols: u16, rows: u16) -> Res<String> {
    state.ptys.open(app, &cwd, cols, rows).map_err(e)
}
#[tauri::command]
fn pty_write(state: State<AppState>, id: String, data: String) -> Res<()> {
    state.ptys.write(&id, &data).map_err(e)
}
#[tauri::command]
fn pty_resize(state: State<AppState>, id: String, cols: u16, rows: u16) -> Res<()> {
    state.ptys.resize(&id, cols, rows).map_err(e)
}
#[tauri::command]
fn pty_close(state: State<AppState>, id: String) {
    state.ptys.close(&id)
}

// ----- integrations (blocking CLI calls run off the main thread)
#[tauri::command]
async fn plugin_list(state: State<'_, AppState>) -> Res<Value> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || extra::plugin_list(&db)).await.map_err(e)?.map_err(e)
}
#[tauri::command]
async fn plugin_toggle(state: State<'_, AppState>, id: String, enable: bool) -> Res<String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || extra::plugin_toggle(&db, &id, enable)).await.map_err(e)?.map_err(e)
}
#[tauri::command]
async fn mcp_health(state: State<'_, AppState>, cwd: Option<String>) -> Res<Vec<Value>> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || extra::mcp_health(&db, cwd)).await.map_err(e)?.map_err(e)
}
#[tauri::command]
fn last_loadout(state: State<AppState>) -> Res<Value> {
    extra::last_loadout(&state.db).map_err(e)
}

// ----- ledger, brain map, dictation, generic UI settings
#[tauri::command]
fn ledger(state: State<AppState>) -> Res<Vec<Value>> {
    extra::ledger(&state.db, 400).map_err(e)
}
#[tauri::command]
fn brain_graph(state: State<AppState>) -> Res<Value> {
    extra::brain_graph(&state.db).map_err(e)
}
#[tauri::command]
fn brain_usage(state: State<AppState>) -> Res<Vec<Value>> {
    extra::brain_usage(&state.db).map_err(e)
}
#[tauri::command]
fn start_dictation(app: tauri::AppHandle) -> Res<()> {
    extra::start_dictation(&app).map_err(e)
}
#[tauri::command]
async fn save_url(src: String, name: Option<String>) -> Res<String> {
    tauri::async_runtime::spawn_blocking(move || extra::save_url(&src, name.as_deref()))
        .await
        .map_err(e)?
        .map_err(e)
}
// ----- questions and approvals from runs (VZN's permission prompt tool)
#[tauri::command]
fn list_asks() -> Vec<Value> {
    mcp::pending()
}
#[tauri::command]
fn answer_ask(id: String, reply: Value) -> Res<()> {
    mcp::answer(&id, reply).map_err(e)
}

// ----- agents (Claude Code subagent files)
#[tauri::command]
fn list_agents(cwd: Option<String>) -> Vec<agents::Agent> {
    agents::list(cwd.as_deref())
}
#[tauri::command]
fn save_agent(agent: agents::Agent, cwd: Option<String>, previous: Option<String>) -> Res<agents::Agent> {
    agents::save(agent, cwd.as_deref(), previous.as_deref()).map_err(e)
}
#[tauri::command]
fn delete_agent(path: String) -> Res<()> {
    agents::delete(&path).map_err(e)
}
/// Draft an agent from a sentence with one short Claude call (uses your plan).
#[tauri::command]
async fn draft_agent(state: State<'_, AppState>, description: String) -> Res<Value> {
    let bin = paths::resolve_binary(&state.db, "claude").ok_or("claude CLI not found")?;
    let prompt = agents::draft_prompt(&description);
    tauri::async_runtime::spawn_blocking(move || -> Res<Value> {
        let out = std::process::Command::new(&bin)
            .args(["-p", "--output-format", "json", "--model", "sonnet", "--tools", ""])
            .arg(&prompt)
            .current_dir(std::env::temp_dir())
            .output()
            .map_err(e)?;
        let v: Value = serde_json::from_slice(&out.stdout).map_err(|x| format!("claude: {x}: {}", String::from_utf8_lossy(&out.stderr)))?;
        let text = v["result"].as_str().unwrap_or("");
        let start = text.find('{').ok_or("no JSON in the reply")?;
        let end = text.rfind('}').ok_or("no JSON in the reply")?;
        serde_json::from_str(&text[start..=end]).map_err(e)
    })
    .await
    .map_err(e)?
}

// ----- slash commands, skills and plugin commands for the composer
#[tauri::command]
fn list_commands(state: State<AppState>, cwd: Option<String>) -> Res<Vec<Value>> {
    extra::slash_commands(&state.db, cwd.as_deref()).map_err(e)
}

#[tauri::command]
fn city_stats(state: State<AppState>) -> Res<Vec<Value>> {
    extra::city_stats(&state.db).map_err(e)
}

// ----- Claude Code history
#[tauri::command]
async fn import_claude(app: tauri::AppHandle, state: State<'_, AppState>) -> Res<Value> {
    let runner = state.runner.clone();
    let a2 = app.clone();
    let rep = tauri::async_runtime::spawn_blocking(move || {
        import::run(&runner, |i, n| { let _ = a2.emit("harness://import", json!({ "done": i, "total": n })); })
    })
    .await
    .map_err(e)?
    .map_err(e)?;
    Ok(json!({ "imported": rep.imported, "updated": rep.updated, "skipped": rep.skipped }))
}

#[tauri::command]
async fn frame_ok(url: String) -> Res<bool> {
    tauri::async_runtime::spawn_blocking(move || extra::frame_ok(&url)).await.map_err(e)
}
const UI_KEYS: &[&str] = &["run_sidebar", "theme", "plugin_dirs", "mcp_extra", "ledger_dismissed", "composer_prefs", "browser_url"];
#[tauri::command]
fn ui_get(state: State<AppState>, key: String) -> Res<Option<String>> {
    if !UI_KEYS.contains(&key.as_str()) { return Err(format!("unknown key {key}")); }
    Ok(db::get_setting(&state.db.lock().unwrap(), &key))
}
#[tauri::command]
fn ui_set(state: State<AppState>, key: String, value: String) -> Res<()> {
    if !UI_KEYS.contains(&key.as_str()) { return Err(format!("unknown key {key}")); }
    if key == "mcp_extra" && !value.trim().is_empty() {
        serde_json::from_str::<Value>(&value).map_err(|err| format!("That isn't valid JSON: {err}"))?;
    }
    db::set_setting(&state.db.lock().unwrap(), &key, &value).map_err(e)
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
    let _ = state.runner.stop(&session_id);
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
    "brain_repo",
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
async fn brain_reindex(app: tauri::AppHandle, state: State<'_, AppState>) -> Res<usize> {
    let r = brain_sync(app, state).await?;
    Ok(r.get("count").and_then(|c| c.as_u64()).unwrap_or(0) as usize)
}

/// Pull the Second Brain from GitHub (cloning it on first use) and reindex.
#[tauri::command]
async fn brain_sync(app: tauri::AppHandle, state: State<'_, AppState>) -> Res<Value> {
    let db = state.db.clone();
    let dir = app.path().app_data_dir().map_err(e)?;
    tauri::async_runtime::spawn_blocking(move || brain::sync(&db, &dir)).await.map_err(e)?.map_err(e)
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
    // Not inside the brain's own clone: writes go through the connector, which commits
    // to GitHub, and the clone's repo rules would only cost tokens here.
    let _ = brain_dir;
    let cwd = cwd.filter(|d| std::path::Path::new(d).is_dir()).unwrap_or(home);
    let req = RunRequest {
        cwd,
        model: None,
        permission_mode: None,
        resume: None,
        append_system_prompt: None,
        allowed_tools: tools,
        effort: None,
        tasks: false,
        ..Default::default()
    };
    state.runner.start("claude", &prompt, Some(title), req).map_err(e)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    paths::adopt_login_shell_path();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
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
                let req = RunRequest { cwd, model: None, permission_mode: Some("acceptEdits".into()), resume: None, append_system_prompt: None, allowed_tools: vec![], effort: None, tasks: true, ..Default::default() };
                let kind = std::env::var("HARNESS_E2E_KIND").unwrap_or_else(|_| "run".into());
                let _ = runner.start_with("claude", &p, None, req, None, None, &kind);
            }
            // Keep the Second Brain fresh: pull from GitHub on launch, then every 15 minutes.
            {
                let (db, dir) = (db.clone(), dir.clone());
                std::thread::spawn(move || loop {
                    let _ = brain::sync(&db, &dir);
                    std::thread::sleep(std::time::Duration::from_secs(900));
                });
            }
            let _ = mcp::RUNNER.set(runner.clone());
            {
                let (r, a) = (runner.clone(), app.handle().clone());
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    if let Ok(rep) = import::run(&r, |_, _| {}) {
                        if rep.imported + rep.updated > 0 {
                            let _ = a.emit("harness://imported", json!({ "imported": rep.imported, "updated": rep.updated }));
                        }
                    }
                });
            }
            app.manage(AppState { db, runner, ptys: pty::Ptys::default() });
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
            brain_action,
            set_session_project,
            list_projects,
            save_project,
            delete_project,
            list_dir,
            read_file,
            pty_open,
            pty_write,
            pty_resize,
            pty_close,
            plugin_list,
            plugin_toggle,
            mcp_health,
            last_loadout,
            ledger,
            brain_graph,
            brain_usage,
            start_dictation,
            save_url,
            brain_sync,
            frame_ok,
            list_asks,
            answer_ask,
            list_agents,
            save_agent,
            delete_agent,
            draft_agent,
            list_commands,
            import_claude,
            city_stats,
            ui_get,
            ui_set
        ])
        .build(tauri::generate_context!())
        .expect("error while building VZN")
        .run(|app, event| {
            // Don't leave agents running in the background after you quit.
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    state.runner.stop_all();
                    state.ptys.close_all();
                }
            }
        });
}
