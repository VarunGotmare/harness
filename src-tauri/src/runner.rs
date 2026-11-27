//! Launches engine CLIs, reads their JSON stream line by line, stores the
//! normalized events and pushes them to the UI live.

use crate::db::{self, Db, SessionRow};
use crate::engine::{self, NormEvent, RunCtx, RunRequest};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

pub struct Runner {
    pub db: Db,
    pub app: AppHandle,
    pub port: u16,
    pub hooks_path: PathBuf,
    children: Mutex<HashMap<String, Arc<Mutex<Child>>>>,
    stopped: Mutex<HashSet<String>>,
    /// Notes waiting for a busy orchestrator ("thread X finished").
    inbox: Mutex<HashMap<String, Vec<String>>>,
}

const FILE_TOOLS: &[&str] = &["Read", "Edit", "MultiEdit", "Write", "NotebookEdit", "NotebookRead"];

impl Runner {
    pub fn new(db: Db, app: AppHandle, port: u16, hooks_path: PathBuf) -> Self {
        Self {
            db,
            app,
            port,
            hooks_path,
            children: Mutex::new(HashMap::new()),
            stopped: Mutex::new(HashSet::new()),
            inbox: Mutex::new(HashMap::new()),
        }
    }

    pub fn start(
        self: &Arc<Self>,
        engine_id: &str,
        prompt: &str,
        title: Option<String>,
        req: RunRequest,
    ) -> anyhow::Result<String> {
        self.start_with(engine_id, prompt, title, req, None, None, "run")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start_with(
        self: &Arc<Self>,
        engine_id: &str,
        prompt: &str,
        title: Option<String>,
        req: RunRequest,
        parent: Option<String>,
        project: Option<String>,
        kind: &str,
    ) -> anyhow::Result<String> {
        let eng = engine::get(engine_id).ok_or_else(|| anyhow::anyhow!("unknown engine {engine_id}"))?;
        if !Path::new(&req.cwd).is_dir() {
            anyhow::bail!("folder does not exist: {}", req.cwd);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let now = db::now_ms();
        let row = SessionRow {
            id: id.clone(),
            engine: eng.id().into(),
            engine_session_id: None,
            title: title.unwrap_or_else(|| make_title(prompt)),
            cwd: req.cwd.clone(),
            model: req.model.clone().filter(|m| !m.is_empty()),
            permission_mode: req.permission_mode.clone(),
            status: "running".into(),
            created_at: now,
            updated_at: now,
            cost_usd: 0.0,
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
            turns: 0,
            duration_ms: 0,
            project_id: project,
            parent_id: parent,
            kind: kind.into(),
            agent: req.agent.clone(),
        };
        db::insert_session(&self.db.lock().unwrap(), &row)?;
        self.emit_session(&id);
        self.spawn_run(&id, eng, prompt, req)?;
        Ok(id)
    }

    /// Start a run with a parent (an orchestrator's thread) and a project.
    pub fn start_child(
        self: &Arc<Self>,
        engine_id: &str,
        prompt: &str,
        title: Option<String>,
        req: RunRequest,
        parent: &str,
        project: Option<String>,
    ) -> anyhow::Result<String> {
        self.start_with(engine_id, prompt, title, req, Some(parent.to_string()), project, "run")
    }

    pub fn follow_up(self: &Arc<Self>, session_id: &str, prompt: &str, allowed_tools: Vec<String>, model: Option<String>, effort: Option<String>) -> anyhow::Result<()> {
        if self.children.lock().unwrap().contains_key(session_id) {
            anyhow::bail!("this session is still running");
        }
        let row = db::get_session(&self.db.lock().unwrap(), session_id)?
            .ok_or_else(|| anyhow::anyhow!("no such session"))?;
        let eng = engine::get(&row.engine).ok_or_else(|| anyhow::anyhow!("unknown engine"))?;
        if !eng.supports_resume() {
            anyhow::bail!("{} sessions can't be continued yet; start a new one", row.engine);
        }
        let agent = row.agent.clone();
        let resume = row
            .engine_session_id
            .clone()
            .ok_or_else(|| anyhow::anyhow!("session never started, nothing to continue"))?;
        let model = model.filter(|m| !m.is_empty()).or(row.model);
        {
            let c = self.db.lock().unwrap();
            let _ = c.execute("UPDATE sessions SET model = ?1 WHERE id = ?2", rusqlite::params![model, session_id]);
        }
        self.set_status(session_id, "running");
        let tasks = db::get_setting(&self.db.lock().unwrap(), "tasks_off").as_deref() != Some("1");
        let req = RunRequest {
            cwd: row.cwd,
            model,
            permission_mode: row.permission_mode,
            resume: Some(resume),
            append_system_prompt: None,
            allowed_tools,
            effort: effort.filter(|e| !e.is_empty()),
            tasks,
            agent,
            ..Default::default()
        };
        self.spawn_run(session_id, eng, prompt, req)
    }

    pub fn stop(&self, session_id: &str) -> anyhow::Result<()> {
        let child = self.children.lock().unwrap().get(session_id).cloned();
        if let Some(c) = child {
            self.stopped.lock().unwrap().insert(session_id.to_string());
            let pid = c.lock().unwrap().id();
            kill_tree(pid);
            let _ = c.lock().unwrap().kill();
        }
        Ok(())
    }

    /// Kill every running agent (used when the app quits).
    pub fn stop_all(&self) {
        let all: Vec<_> = self.children.lock().unwrap().values().cloned().collect();
        for c in all {
            let pid = c.lock().unwrap().id();
            kill_tree(pid);
            let _ = c.lock().unwrap().kill();
        }
    }

    pub fn running_count(&self) -> usize {
        self.children.lock().unwrap().len()
    }

    fn spawn_run(
        self: &Arc<Self>,
        session_id: &str,
        eng: Box<dyn engine::Engine>,
        prompt: &str,
        req: RunRequest,
    ) -> anyhow::Result<()> {
        let binary = crate::paths::resolve_binary(&self.db, eng.id())
            .ok_or_else(|| anyhow::anyhow!("`{}` CLI not found. Install it or set its path in Settings.", eng.id()))?;
        let ctx = RunCtx {
            harness_session_id: session_id.to_string(),
            collector_port: self.port,
            hooks_settings_path: self.hooks_path.clone(),
        };
        let mut req = req;
        self.apply_integrations(&mut req, session_id);
        let mut cmd = eng.command(&binary, &req, &ctx);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

        self.record(session_id, &NormEvent::UserPrompt { text: prompt.to_string() });

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                self.record(session_id, &NormEvent::Stderr { text: format!("failed to start {binary}: {e}") });
                self.set_status(session_id, "error");
                return Err(e.into());
            }
        };
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(prompt.as_bytes())?;
        }
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let child = Arc::new(Mutex::new(child));
        self.children.lock().unwrap().insert(session_id.to_string(), child.clone());

        // Totals before this run, so live usage and the final result add on top.
        let base = db::get_session(&self.db.lock().unwrap(), session_id)?.unwrap();

        let me = self.clone();
        let sid = session_id.to_string();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    me.record(&sid, &NormEvent::Stderr { text: line });
                }
            }
        });

        let me = self.clone();
        let sid = session_id.to_string();
        let cwd = req.cwd.clone();
        std::thread::spawn(move || {
            let mut seen_msgs: HashSet<String> = HashSet::new();
            let (mut li, mut lo, mut lcr, mut lcw) = (0i64, 0i64, 0i64, 0i64);
            let mut got_result = false;
            let mut ok = true;
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line.trim().is_empty() {
                    continue;
                }
                for ev in eng.parse_line(&line) {
                    match &ev {
                        NormEvent::Init { engine_session_id, model, .. } => {
                            let c = me.db.lock().unwrap();
                            let _ = c.execute(
                                "UPDATE sessions SET engine_session_id = ?1, model = COALESCE(?2, model) WHERE id = ?3",
                                rusqlite::params![engine_session_id, model, sid],
                            );
                        }
                        NormEvent::Usage { message_id, input, output, cache_read, cache_write } => {
                            if seen_msgs.insert(message_id.clone()) {
                                li += input;
                                lo += output;
                                lcr += cache_read;
                                lcw += cache_write;
                                me.set_tokens(&sid, &base, li, lo, lcr, lcw, None, None, None);
                            } else {
                                continue; // one usage row per message is enough (feeds the context view)
                            }
                        }
                        NormEvent::RateLimit { .. } => {
                            let v = serde_json::to_value(&ev).unwrap_or(Value::Null);
                            let _ = db::set_setting(&me.db.lock().unwrap(), "plan_limits", &json!({ "ts": db::now_ms(), "limits": v }).to_string());
                            let _ = me.app.emit("harness://limits", &v);
                            continue;
                        }
                        NormEvent::ToolUse { name, input, .. } => {
                            if FILE_TOOLS.contains(&name.as_str()) {
                                if let Some(p) = input
                                    .get("file_path")
                                    .or_else(|| input.get("notebook_path"))
                                    .and_then(|p| p.as_str())
                                {
                                    me.touch(&sid, &relative(&cwd, p), name);
                                }
                            }
                        }
                        NormEvent::Result { ok: rok, cost_usd, duration_ms, turns, input, output, cache_read, cache_write, .. } => {
                            got_result = true;
                            ok = *rok;
                            me.set_tokens(
                                &sid, &base,
                                (*input).max(li), (*output).max(lo), (*cache_read).max(lcr), (*cache_write).max(lcw),
                                *cost_usd, *duration_ms, *turns,
                            );
                        }
                        _ => {}
                    }
                    me.record(&sid, &ev);
                }
            }
            let code = child.lock().unwrap().wait().ok().and_then(|s| s.code());
            me.children.lock().unwrap().remove(&sid);
            let was_stopped = me.stopped.lock().unwrap().remove(&sid);
            me.record(&sid, &NormEvent::Exit { code });
            let status = if was_stopped {
                "stopped"
            } else if got_result && ok && code.unwrap_or(0) == 0 {
                "done"
            } else {
                "error"
            };
            me.set_status(&sid, status);
            crate::mcp::cancel_for(&me.app, &sid);
            me.after_run(&sid, status);
        });
        Ok(())
    }

    /// Tell an orchestrator its thread finished; deliver queued notes when it's free.
    fn after_run(self: &Arc<Self>, sid: &str, status: &str) {
        let row = db::get_session(&self.db.lock().unwrap(), sid).ok().flatten();
        let Some(row) = row else { return };
        if let Some(parent) = row.parent_id.clone() {
            let summary = {
                let c = self.db.lock().unwrap();
                c.query_row(
                    "SELECT json_extract(payload, '$.text') FROM events WHERE session_id = ?1 AND kind IN ('summary','text') ORDER BY id DESC LIMIT 1",
                    [sid],
                    |r| r.get::<_, Option<String>>(0),
                )
                .ok()
                .flatten()
                .unwrap_or_default()
            };
            let short: String = summary.chars().take(500).collect();
            let word = match status { "done" => "finished", "stopped" => "was stopped", _ => "failed" };
            self.inbox.lock().unwrap().entry(parent.clone()).or_default().push(format!(
                "Thread \"{}\" ({}) {word}. {}",
                row.title, row.id, if short.is_empty() { String::new() } else { format!("Its last words: {short}") }
            ));
            self.deliver(&parent);
        }
        if row.kind == "orchestrator" {
            self.deliver(sid);
        }
    }

    fn deliver(self: &Arc<Self>, orchestrator: &str) {
        if self.children.lock().unwrap().contains_key(orchestrator) {
            return; // busy: it gets them when this turn ends
        }
        let notes = self.inbox.lock().unwrap().remove(orchestrator).unwrap_or_default();
        if notes.is_empty() {
            return;
        }
        let msg = format!("[VZN] {}\nRead the thread(s) if you need details, then carry on.", notes.join("\n"));
        if self.follow_up(orchestrator, &msg, vec![], None, None).is_err() {
            self.inbox.lock().unwrap().insert(orchestrator.to_string(), notes);
        }
    }

    /// Plugin folders and extra MCP servers from Integrations apply to every Claude run.
    fn apply_integrations(&self, req: &mut RunRequest, session_id: &str) {
        // VZN's own MCP server: questions, approvals and (for orchestrators) threads.
        if let Some(dir) = self.hooks_path.parent() {
            if let Some(f) = crate::mcp::config_for(dir, self.port, session_id) {
                req.mcp_configs.push(f);
                req.allowed_tools.push("mcp__vzn".into());
                if req.permission_mode.as_deref() != Some("bypassPermissions") {
                    req.permission_tool = Some("mcp__vzn__approve".into());
                }
            }
        }
        let kind = db::get_session(&self.db.lock().unwrap(), session_id).ok().flatten().map(|s| s.kind);
        if kind.as_deref() == Some("orchestrator") {
            let p = crate::mcp::ORCHESTRATOR_PROMPT.to_string();
            req.append_system_prompt = Some(match req.append_system_prompt.take() { Some(s) => format!("{p}\n\n{s}"), None => p });
        }
        // A run as one of your agents may rewrite that agent's file when you ask it to.
        if let Some(a) = req.agent.clone().filter(|a| !a.is_empty()) {
            if let Some(p) = crate::agents::file_of(&a, &req.cwd) {
                // `//` marks an absolute path in permission rules.
                req.allowed_tools.push(format!("Edit(/{})", p));
                req.allowed_tools.push(format!("Write(/{})", p));
                let note = format!("Your agent definition is the file {p}. If the user asks you to change how you work (your instructions, description, model or tools), edit that file directly, keep its frontmatter valid, and tell them it applies from the next message.");
                req.append_system_prompt = Some(match req.append_system_prompt.take() { Some(s) => format!("{s}\n\n{note}"), None => note });
            }
        }
        let (dirs, mcp) = {
            let c = self.db.lock().unwrap();
            (db::get_setting(&c, "plugin_dirs"), db::get_setting(&c, "mcp_extra"))
        };
        if let Some(list) = dirs.and_then(|d| serde_json::from_str::<Vec<Value>>(&d).ok()) {
            for d in list {
                if d.get("on").and_then(|o| o.as_bool()).unwrap_or(true) {
                    if let Some(p) = d.get("path").and_then(|p| p.as_str()).filter(|p| Path::new(p).exists()) {
                        req.plugin_dirs.push(p.to_string());
                    }
                }
            }
        }
        if let Some(m) = mcp.filter(|m| !m.trim().is_empty()) {
            if serde_json::from_str::<Value>(&m).is_ok() {
                if let Some(dir) = self.hooks_path.parent() {
                    let f = dir.join("mcp.extra.json");
                    if std::fs::write(&f, &m).is_ok() {
                        req.mcp_configs.push(f.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }

    /// Write inline base64 media to files so the DB stays small and the UI loads them by path.
    fn store_media(&self, payload: &mut Value) {
        use base64::Engine;
        let Some(list) = payload.get_mut("media").and_then(|m| m.as_array_mut()) else { return };
        let Some(dir) = self.hooks_path.parent().map(|d| d.join("media")) else { return };
        let _ = std::fs::create_dir_all(&dir);
        for m in list.iter_mut() {
            let Some(data) = m.get("data").and_then(|d| d.as_str()) else { continue };
            let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) else { continue };
            let mime = m.get("mime").and_then(|x| x.as_str()).unwrap_or("image/png");
            let ext = mime.rsplit('/').next().unwrap_or("png").replace("jpeg", "jpg").replace("svg+xml", "svg");
            let f = dir.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
            if std::fs::write(&f, bytes).is_ok() {
                if let Some(o) = m.as_object_mut() {
                    o.remove("data");
                    o.insert("path".into(), Value::String(f.to_string_lossy().into_owned()));
                }
            }
        }
    }

    /// Store an event with its own timestamp, without telling the UI (imports).
    pub fn import_event(&self, session_id: &str, ts: i64, ev: &NormEvent) {
        let mut payload = serde_json::to_value(ev).unwrap_or(Value::Null);
        if matches!(ev, NormEvent::ToolResult { media, .. } if !media.is_empty()) {
            self.store_media(&mut payload);
        }
        let c = self.db.lock().unwrap();
        let _ = c.execute(
            "INSERT INTO events (session_id, ts, kind, payload) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![session_id, ts, ev.kind(), payload.to_string()],
        );
    }

    fn record(&self, session_id: &str, ev: &NormEvent) {
        let mut payload = serde_json::to_value(ev).unwrap_or(Value::Null);
        if matches!(ev, NormEvent::ToolResult { media, .. } if !media.is_empty()) {
            self.store_media(&mut payload);
        }
        let id = {
            let c = self.db.lock().unwrap();
            let id = db::insert_event(&c, session_id, ev.kind(), &payload).unwrap_or(0);
            let _ = c.execute(
                "UPDATE sessions SET updated_at = ?1 WHERE id = ?2",
                rusqlite::params![db::now_ms(), session_id],
            );
            id
        };
        let _ = self.app.emit(
            "harness://event",
            json!({ "id": id, "session_id": session_id, "ts": db::now_ms(), "kind": ev.kind(), "payload": payload }),
        );
    }

    fn touch(&self, session_id: &str, path: &str, tool: &str) {
        let ts = db::now_ms();
        {
            let c = self.db.lock().unwrap();
            let _ = c.execute(
                "INSERT INTO file_touches (session_id, ts, path, tool) VALUES (?1,?2,?3,?4)",
                rusqlite::params![session_id, ts, path, tool],
            );
        }
        let _ = self.app.emit(
            "harness://touch",
            json!({ "session_id": session_id, "path": path, "tool": tool, "ts": ts }),
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn set_tokens(
        &self,
        sid: &str,
        base: &SessionRow,
        i: i64,
        o: i64,
        cr: i64,
        cw: i64,
        cost: Option<f64>,
        dur: Option<i64>,
        turns: Option<i64>,
    ) {
        {
            let c = self.db.lock().unwrap();
            let _ = c.execute(
                "UPDATE sessions SET input_tokens=?1, output_tokens=?2, cache_read_tokens=?3, cache_write_tokens=?4,
                    cost_usd = ?5, duration_ms = ?6, turns = ?7, updated_at = ?8 WHERE id = ?9",
                rusqlite::params![
                    base.input_tokens + i,
                    base.output_tokens + o,
                    base.cache_read_tokens + cr,
                    base.cache_write_tokens + cw,
                    base.cost_usd + cost.unwrap_or(0.0),
                    base.duration_ms + dur.unwrap_or(0),
                    base.turns + turns.unwrap_or(0),
                    db::now_ms(),
                    sid
                ],
            );
        }
        self.emit_session(sid);
    }

    fn set_status(&self, sid: &str, status: &str) {
        {
            let c = self.db.lock().unwrap();
            let _ = c.execute(
                "UPDATE sessions SET status = ?1, updated_at = ?2 WHERE id = ?3",
                rusqlite::params![status, db::now_ms(), sid],
            );
        }
        self.emit_session(sid);
    }

    fn emit_session(&self, sid: &str) {
        let row = db::get_session(&self.db.lock().unwrap(), sid).ok().flatten();
        if let Some(r) = row {
            let _ = self.app.emit("harness://session", r);
        }
    }
}

pub fn make_title(prompt: &str) -> String {
    let first = prompt.lines().find(|l| !l.trim().is_empty()).unwrap_or("Untitled").trim();
    let mut t: String = first.chars().take(64).collect();
    if first.chars().count() > 64 {
        t.push('…');
    }
    t
}

fn relative(cwd: &str, p: &str) -> String {
    let path = Path::new(p);
    path.strip_prefix(cwd)
        .map(|r| r.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| p.replace('\\', "/"))
}

fn kill_tree(pid: u32) {
    #[cfg(unix)]
    {
        let _ = std::process::Command::new("kill").arg("-TERM").arg(format!("-{pid}")).status();
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .creation_flags(0x0800_0000)
            .status();
    }
}
