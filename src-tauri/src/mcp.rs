//! VZN's own MCP server, served by the collector at `/mcp?s=<harness session>`.
//!
//! Every Claude run gets it, for two things:
//! - `approve`: the `--permission-prompt-tool`. When Claude Code would ask you
//!   something (a tool call the permission mode doesn't cover, a question from
//!   AskUserQuestion, a plan from ExitPlanMode), it calls this tool and waits. VZN shows
//!   a card in the chat and answers with what you pick.
//! - Orchestrator tools (only for a project's main chat): start, read, message and
//!   stop threads, each a normal VZN run with its own model and agent.
//!
//! Plain JSON-RPC over HTTP POST (MCP Streamable HTTP without SSE).

use crate::db::{self, Db};
use crate::engine::RunRequest;
use crate::runner::Runner;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub static RUNNER: OnceLock<Arc<Runner>> = OnceLock::new();

struct Ask {
    info: Value,
    tx: Sender<Value>,
}
static ASKS: OnceLock<Mutex<HashMap<String, Ask>>> = OnceLock::new();
static ALWAYS: OnceLock<Mutex<HashMap<String, HashSet<String>>>> = OnceLock::new();
fn asks() -> &'static Mutex<HashMap<String, Ask>> {
    ASKS.get_or_init(Default::default)
}
fn always() -> &'static Mutex<HashMap<String, HashSet<String>>> {
    ALWAYS.get_or_init(Default::default)
}

/// Pending questions and approvals, for the UI.
pub fn pending() -> Vec<Value> {
    let mut v: Vec<Value> = asks().lock().unwrap().values().map(|a| a.info.clone()).collect();
    v.sort_by_key(|a| a["ts"].as_i64().unwrap_or(0));
    v
}

/// The UI's answer: `{behavior: "allow"|"deny", updatedInput?, message?, always?}`.
pub fn answer(id: &str, mut reply: Value) -> anyhow::Result<()> {
    let a = asks().lock().unwrap().remove(id).ok_or_else(|| anyhow::anyhow!("that request is gone"))?;
    if reply.get("always").and_then(|x| x.as_bool()) == Some(true) {
        let sid = a.info["session_id"].as_str().unwrap_or("").to_string();
        let tool = a.info["tool_name"].as_str().unwrap_or("").to_string();
        always().lock().unwrap().entry(sid).or_default().insert(tool);
    }
    if let Some(o) = reply.as_object_mut() {
        o.remove("always");
    }
    let _ = a.tx.send(reply);
    Ok(())
}

/// Drop a run's open requests (it was stopped or finished).
pub fn cancel_for(app: &AppHandle, session_id: &str) {
    let mut m = asks().lock().unwrap();
    let ids: Vec<String> = m.iter().filter(|(_, a)| a.info["session_id"] == session_id).map(|(k, _)| k.clone()).collect();
    for id in ids {
        if let Some(a) = m.remove(&id) {
            let _ = a.tx.send(json!({ "behavior": "deny", "message": "The run ended." }));
        }
    }
    drop(m);
    let _ = app.emit("harness://ask", json!({ "session_id": session_id, "gone": true }));
}

/// The MCP config file that points a run at this server.
pub fn config_for(dir: &std::path::Path, port: u16, session_id: &str) -> Option<String> {
    let d = dir.join("mcp");
    std::fs::create_dir_all(&d).ok()?;
    let f = d.join(format!("vzn-{session_id}.json"));
    let cfg = json!({ "mcpServers": { "vzn": { "type": "http", "url": format!("http://127.0.0.1:{port}/mcp?s={session_id}") } } });
    std::fs::write(&f, cfg.to_string()).ok()?;
    Some(f.to_string_lossy().into_owned())
}

pub const ORCHESTRATOR_PROMPT: &str = "You are the main chat of a VZN project: an orchestrator. You plan the work and hand pieces of it to threads, each a separate Claude Code run in the project folder that you start with the vzn tools (start_thread, list_threads, read_thread, message_thread, stop_thread). Pick a model per thread to fit the job (haiku for quick, mechanical work; sonnet for normal coding; opus for hard design or debugging) and an agent when one of the user's agents fits. Give each thread a short title and a complete, self-contained brief: it can't see this chat. Run independent threads in parallel. You'll get a message when a thread finishes; then read it, check the result, and decide what's next. Keep the user in the loop with short updates. Do small things (a quick question, a one-line answer) yourself instead of starting a thread.";

fn tools(orchestrator: bool) -> Value {
    let mut t = vec![json!({
        "name": "approve",
        "description": "Ask the VZN user to approve a tool call, answer a question, or approve a plan. Used as Claude Code's permission prompt tool.",
        "inputSchema": { "type": "object", "properties": {
            "tool_name": { "type": "string" }, "input": { "type": "object" }, "tool_use_id": { "type": "string" }
        }, "required": ["tool_name", "input"] }
    })];
    t.push(json!({
        "name": "ask_user",
        "description": "Ask the user a question in VZN and wait for the answer. Use it when you need a decision or a preference before going on (instead of guessing). Give 2 to 4 short options; the user can also type their own answer.",
        "inputSchema": { "type": "object", "properties": {
            "question": { "type": "string" },
            "options": { "type": "array", "items": { "type": "object", "properties": { "label": { "type": "string" }, "description": { "type": "string" } }, "required": ["label"] } },
            "multi_select": { "type": "boolean" }
        }, "required": ["question"] }
    }));
    if orchestrator {
        t.extend([
            json!({ "name": "start_thread", "description": "Start a new thread: a separate Claude Code run in the project folder. Returns its thread_id. It runs in the background; you get a message when it finishes.",
                "inputSchema": { "type": "object", "properties": {
                    "title": { "type": "string", "description": "Short title, 3 to 6 words" },
                    "brief": { "type": "string", "description": "Complete, self-contained instructions for the thread" },
                    "model": { "type": "string", "description": "haiku, sonnet, opus, or a full model id. Empty = default" },
                    "effort": { "type": "string", "enum": ["", "low", "medium", "high", "xhigh", "max"] },
                    "agent": { "type": "string", "description": "Name of one of the user's Claude Code agents to run the thread as (optional)" },
                    "permission_mode": { "type": "string", "enum": ["", "default", "acceptEdits", "plan", "bypassPermissions"], "description": "Default acceptEdits" }
                }, "required": ["title", "brief"] } }),
            json!({ "name": "list_threads", "description": "List this project's threads with status, model, cost and their latest summary.",
                "inputSchema": { "type": "object", "properties": {} } }),
            json!({ "name": "read_thread", "description": "Read a thread's recent messages and final result.",
                "inputSchema": { "type": "object", "properties": { "thread_id": { "type": "string" }, "last": { "type": "integer", "description": "How many recent messages, default 6" } }, "required": ["thread_id"] } }),
            json!({ "name": "message_thread", "description": "Send a follow-up to a finished thread (it continues with its context).",
                "inputSchema": { "type": "object", "properties": { "thread_id": { "type": "string" }, "message": { "type": "string" }, "model": { "type": "string" } }, "required": ["thread_id", "message"] } }),
            json!({ "name": "stop_thread", "description": "Stop a running thread.",
                "inputSchema": { "type": "object", "properties": { "thread_id": { "type": "string" } }, "required": ["thread_id"] } }),
        ]);
    }
    Value::Array(t)
}

/// Handle one JSON-RPC request. Returns None for notifications (no body).
pub fn handle(app: &AppHandle, db: &Db, session_id: &str, body: &str) -> Option<Value> {
    let req: Value = serde_json::from_str(body).ok()?;
    let id = req.get("id").cloned()?;
    let method = req["method"].as_str().unwrap_or("");
    let orchestrator = db::get_session(&db.lock().unwrap(), session_id).ok().flatten().map(|s| s.kind == "orchestrator").unwrap_or(false);
    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": req["params"]["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "vzn", "version": env!("CARGO_PKG_VERSION") }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools(orchestrator) })),
        "tools/call" => {
            let name = req["params"]["name"].as_str().unwrap_or("");
            let args = req["params"]["arguments"].clone();
            let r = match name {
                "approve" => Ok(approve(app, session_id, &args)),
                "ask_user" => {
                    let r = approve(app, session_id, &json!({ "tool_name": "ask_user", "input": args }));
                    Ok(if r["behavior"] == "allow" { json!(format!("The user answered: {}", r["updatedInput"]["answer"].as_str().unwrap_or("(no answer)"))) } else { json!(format!("The user declined to answer. {}", r["message"].as_str().unwrap_or(""))) })
                }
                _ if orchestrator => orchestrate(db, session_id, name, &args),
                _ => Err(anyhow::anyhow!("unknown tool {name}")),
            };
            Ok(match r {
                Ok(v) => json!({ "content": [{ "type": "text", "text": if v.is_string() { v.as_str().unwrap().to_string() } else { v.to_string() } }] }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e.to_string() }], "isError": true }),
            })
        }
        _ => Err(json!({ "code": -32601, "message": format!("no method {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

fn approve(app: &AppHandle, session_id: &str, args: &Value) -> Value {
    let tool = args["tool_name"].as_str().unwrap_or("").to_string();
    let input = args.get("input").cloned().unwrap_or(json!({}));
    let interactive = tool == "AskUserQuestion" || tool == "ExitPlanMode" || tool == "ask_user";
    if !interactive && always().lock().unwrap().get(session_id).map(|s| s.contains(&tool)).unwrap_or(false) {
        return json!({ "behavior": "allow", "updatedInput": input });
    }
    let id = uuid::Uuid::new_v4().to_string();
    let info = json!({ "id": id, "session_id": session_id, "tool_name": tool, "input": input, "tool_use_id": args.get("tool_use_id"), "ts": db::now_ms() });
    let (tx, rx) = channel();
    #[cfg(debug_assertions)]
    if std::env::var("HARNESS_E2E_AUTOANSWER").is_ok() {
        eprintln!("E2E ASK {}", info);
        let mut answers = serde_json::Map::new();
        for q in input["questions"].as_array().into_iter().flatten() {
            if let (Some(qt), Some(l)) = (q["question"].as_str(), q["options"][0]["label"].as_str()) {
                answers.insert(qt.into(), json!(l));
            }
        }
        let mut up = input.clone();
        if let Some(l) = input["options"][0]["label"].as_str() {
            up["answer"] = json!(l);
        }
        if !answers.is_empty() {
            up["answers"] = Value::Object(answers);
        }
        return json!({ "behavior": "allow", "updatedInput": up });
    }
    asks().lock().unwrap().insert(id.clone(), Ask { info: info.clone(), tx });
    let _ = app.emit("harness://ask", &info);
    let reply = rx.recv_timeout(Duration::from_secs(60 * 60)).unwrap_or_else(|_| {
        asks().lock().unwrap().remove(&id);
        json!({ "behavior": "deny", "message": "Nobody answered in VZN within an hour." })
    });
    let _ = app.emit("harness://ask", json!({ "id": id, "session_id": session_id, "gone": true }));
    // Claude Code wants allow replies to carry the (possibly edited) input.
    let mut reply = reply;
    if reply["behavior"] == "allow" && reply.get("updatedInput").is_none() {
        reply["updatedInput"] = input;
    }
    reply
}

fn orchestrate(db: &Db, me: &str, name: &str, a: &Value) -> anyhow::Result<Value> {
    let runner = RUNNER.get().ok_or_else(|| anyhow::anyhow!("VZN is starting"))?;
    let parent = db::get_session(&db.lock().unwrap(), me)?.ok_or_else(|| anyhow::anyhow!("no session"))?;
    let s = |k: &str| a[k].as_str().map(str::trim).filter(|x| !x.is_empty()).map(String::from);
    let child_of = |tid: &str| -> anyhow::Result<db::SessionRow> {
        let t = db::get_session(&db.lock().unwrap(), tid)?.ok_or_else(|| anyhow::anyhow!("no thread {tid}"))?;
        if t.parent_id.as_deref() != Some(me) && (t.project_id.is_none() || t.project_id != parent.project_id) {
            anyhow::bail!("{tid} isn't one of this project's threads");
        }
        Ok(t)
    };
    match name {
        "start_thread" => {
            let brief = s("brief").ok_or_else(|| anyhow::anyhow!("brief is required"))?;
            let req = RunRequest {
                cwd: parent.cwd.clone(),
                model: s("model"),
                permission_mode: s("permission_mode").or(Some("acceptEdits".into())),
                effort: s("effort"),
                agent: s("agent"),
                tasks: true,
                ..Default::default()
            };
            let id = runner.start_child("claude", &brief, s("title"), req, me, parent.project_id.clone())?;
            Ok(json!({ "thread_id": id, "status": "running" }))
        }
        "list_threads" => {
            let c = db.lock().unwrap();
            let all = db::list_sessions(&c)?;
            let rows: Vec<Value> = all
                .iter()
                .filter(|t| t.id != me && (t.parent_id.as_deref() == Some(me) || (parent.project_id.is_some() && t.project_id == parent.project_id && t.kind != "orchestrator")))
                .take(40)
                .map(|t| json!({ "thread_id": t.id, "title": t.title, "status": t.status, "model": t.model, "agent": t.agent, "cost_usd": (t.cost_usd * 1000.0).round() / 1000.0, "started_by_you": t.parent_id.as_deref() == Some(me), "summary": last_summary(&c, &t.id) }))
                .collect();
            Ok(Value::Array(rows))
        }
        "read_thread" => {
            let t = child_of(a["thread_id"].as_str().unwrap_or(""))?;
            let last = a["last"].as_u64().unwrap_or(6).clamp(1, 30) as usize;
            let c = db.lock().unwrap();
            let evs = db::events_for(&c, &t.id)?;
            let mut msgs: Vec<Value> = vec![];
            for e in &evs {
                let p = &e.payload;
                match p["kind"].as_str().unwrap_or("") {
                    "user_prompt" => msgs.push(json!({ "from": "brief", "text": clip(p["text"].as_str().unwrap_or(""), 3000) })),
                    "text" => msgs.push(json!({ "from": "thread", "text": clip(p["text"].as_str().unwrap_or(""), 6000) })),
                    "tool_use" => msgs.push(json!({ "from": "tool", "text": p["name"] })),
                    "result" if p["ok"] == false => msgs.push(json!({ "from": "error", "text": p["text"] })),
                    _ => {}
                }
            }
            // Collapse runs of tool calls into one line.
            let mut out: Vec<Value> = vec![];
            for m in msgs {
                if m["from"] == "tool" {
                    if let Some(l) = out.last_mut().filter(|l| l["from"] == "tools") {
                        let n = l["count"].as_u64().unwrap_or(1) + 1;
                        l["count"] = json!(n);
                        continue;
                    }
                    out.push(json!({ "from": "tools", "count": 1 }));
                } else {
                    out.push(m);
                }
            }
            let start = out.len().saturating_sub(last);
            Ok(json!({ "thread_id": t.id, "title": t.title, "status": t.status, "cost_usd": t.cost_usd, "summary": last_summary(&c, &t.id), "messages": out[start..] }))
        }
        "message_thread" => {
            let t = child_of(a["thread_id"].as_str().unwrap_or(""))?;
            let msg = s("message").ok_or_else(|| anyhow::anyhow!("message is required"))?;
            runner.follow_up(&t.id, &msg, vec![], s("model"), None)?;
            Ok(json!({ "thread_id": t.id, "status": "running" }))
        }
        "stop_thread" => {
            let t = child_of(a["thread_id"].as_str().unwrap_or(""))?;
            runner.stop(&t.id)?;
            Ok(json!({ "thread_id": t.id, "status": "stopping" }))
        }
        _ => anyhow::bail!("unknown tool {name}"),
    }
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { format!("{}…", s.chars().take(n).collect::<String>()) }
}

fn last_summary(c: &rusqlite::Connection, sid: &str) -> Option<String> {
    c.query_row(
        "SELECT json_extract(payload, '$.text') FROM events WHERE session_id = ?1 AND kind IN ('summary','text') ORDER BY id DESC LIMIT 1",
        [sid],
        |r| r.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
    .map(|t| clip(&t, 600))
}
