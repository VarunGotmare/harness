//! Local collector on 127.0.0.1. Receives:
//!   POST /hook?h=<harness session>   Claude Code hook payloads (via curl from the hook command)
//!   POST /v1/metrics                 OTLP/HTTP JSON metrics from Claude Code
//!   POST /v1/logs                    OTLP/HTTP JSON log events from Claude Code
//! Everything lands in SQLite and is pushed to the UI as an event.

use crate::db::{self, Db};
use rusqlite::params;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

pub fn start(app: AppHandle, db: Db, preferred: u16) -> u16 {
    let mut port = preferred;
    let server = loop {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(s) => break s,
            Err(_) if port < preferred + 20 => port += 1,
            Err(e) => panic!("collector could not bind: {e}"),
        }
    };
    std::thread::spawn(move || {
        for mut req in server.incoming_requests() {
            let (app, db) = (app.clone(), db.clone());
            // One thread per request: an approval can wait minutes for you.
            std::thread::spawn(move || {
                let url = req.url().to_string();
                let mut body = String::new();
                let _ = req.as_reader().read_to_string(&mut body);
                let path = url.split('?').next().unwrap_or("").to_string();
                let query = url.split_once('?').map(|(_, q)| q).unwrap_or("").to_string();
                let json_h = "Content-Type: application/json".parse::<tiny_http::Header>().unwrap();
                if path == "/mcp" {
                    let sid = query_param(&query, "s").unwrap_or("").to_string();
                    if req.method() != &tiny_http::Method::Post {
                        let _ = req.respond(tiny_http::Response::empty(405));
                        return;
                    }
                    match crate::mcp::handle(&app, &db, &sid, &body) {
                        Some(v) => { let _ = req.respond(tiny_http::Response::from_string(v.to_string()).with_header(json_h)); }
                        None => { let _ = req.respond(tiny_http::Response::empty(202)); }
                    }
                    return;
                }
                let result = match path.as_str() {
                    "/hook" => handle_hook(&app, &db, &query, &body),
                    "/v1/metrics" => handle_metrics(&app, &db, &body),
                    "/v1/logs" => handle_logs(&app, &db, &body),
                    "/health" => Ok(()),
                    _ => Err(anyhow::anyhow!("not found")),
                };
                let (code, msg) = match result {
                    Ok(()) => (200, "{}".to_string()),
                    Err(e) => (400, json!({ "error": e.to_string() }).to_string()),
                };
                let _ = req.respond(tiny_http::Response::from_string(msg).with_status_code(code).with_header(json_h));
            });
        }
    });
    port
}

fn query_param<'a>(q: &'a str, key: &str) -> Option<&'a str> {
    q.split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v)
        .filter(|v| !v.is_empty())
}

fn handle_hook(app: &AppHandle, db: &Db, query: &str, body: &str) -> anyhow::Result<()> {
    let v: Value = serde_json::from_str(body)?;
    let esid = v.get("session_id").and_then(|s| s.as_str()).map(String::from);
    let event = v.get("hook_event_name").and_then(|s| s.as_str()).map(String::from);
    let tool = v.get("tool_name").and_then(|s| s.as_str()).map(String::from);
    let conn = db.lock().unwrap();
    let sid = query_param(query, "h")
        .map(String::from)
        .or_else(|| esid.as_deref().and_then(|e| db::session_by_engine_id(&conn, e)));
    conn.execute(
        "INSERT INTO hook_events (session_id, engine_session_id, ts, event_name, tool_name, payload) VALUES (?1,?2,?3,?4,?5,?6)",
        params![sid, esid, db::now_ms(), event, tool, body],
    )?;
    let id = conn.last_insert_rowid();
    drop(conn);
    let _ = app.emit(
        "harness://hook",
        json!({ "id": id, "session_id": sid, "ts": db::now_ms(), "event_name": event, "tool_name": tool }),
    );
    Ok(())
}

/// OTLP JSON attributes -> flat object.
fn attrs(list: Option<&Value>) -> serde_json::Map<String, Value> {
    let mut m = serde_json::Map::new();
    if let Some(arr) = list.and_then(|a| a.as_array()) {
        for a in arr {
            let k = a.get("key").and_then(|k| k.as_str()).unwrap_or("").to_string();
            let val = a.get("value").cloned().unwrap_or(Value::Null);
            let flat = val
                .get("stringValue")
                .cloned()
                .or_else(|| val.get("intValue").cloned())
                .or_else(|| val.get("doubleValue").cloned())
                .or_else(|| val.get("boolValue").cloned())
                .unwrap_or(val);
            m.insert(k, flat);
        }
    }
    m
}

fn nanos_to_ms(v: Option<&Value>) -> i64 {
    v.and_then(|x| x.as_str().and_then(|s| s.parse::<i64>().ok()).or_else(|| x.as_i64()))
        .map(|n| n / 1_000_000)
        .filter(|n| *n > 0)
        .unwrap_or_else(db::now_ms)
}

fn handle_metrics(app: &AppHandle, db: &Db, body: &str) -> anyhow::Result<()> {
    let v: Value = serde_json::from_str(body)?;
    let conn = db.lock().unwrap();
    let mut n = 0;
    for rm in v.get("resourceMetrics").and_then(|x| x.as_array()).into_iter().flatten() {
        let res = attrs(rm.pointer("/resource/attributes"));
        for sm in rm.get("scopeMetrics").and_then(|x| x.as_array()).into_iter().flatten() {
            for m in sm.get("metrics").and_then(|x| x.as_array()).into_iter().flatten() {
                let name = m.get("name").and_then(|x| x.as_str()).unwrap_or("");
                let data = m.get("sum").or_else(|| m.get("gauge"));
                for dp in data
                    .and_then(|d| d.get("dataPoints"))
                    .and_then(|x| x.as_array())
                    .into_iter()
                    .flatten()
                {
                    let value = dp
                        .get("asDouble")
                        .and_then(|x| x.as_f64())
                        .or_else(|| {
                            dp.get("asInt").and_then(|x| {
                                x.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| x.as_f64())
                            })
                        })
                        .unwrap_or(0.0);
                    let mut a = attrs(dp.get("attributes"));
                    for (k, val) in res.iter() {
                        a.entry(k.clone()).or_insert(val.clone());
                    }
                    let esid = a.get("session.id").and_then(|x| x.as_str()).map(String::from);
                    conn.execute(
                        "INSERT INTO metrics (ts, name, value, engine_session_id, attrs) VALUES (?1,?2,?3,?4,?5)",
                        params![nanos_to_ms(dp.get("timeUnixNano")), name, value, esid, Value::Object(a).to_string()],
                    )?;
                    n += 1;
                }
            }
        }
    }
    drop(conn);
    let _ = app.emit("harness://otel", json!({ "metrics": n }));
    Ok(())
}

fn handle_logs(app: &AppHandle, db: &Db, body: &str) -> anyhow::Result<()> {
    let v: Value = serde_json::from_str(body)?;
    let conn = db.lock().unwrap();
    let mut n = 0;
    for rl in v.get("resourceLogs").and_then(|x| x.as_array()).into_iter().flatten() {
        for sl in rl.get("scopeLogs").and_then(|x| x.as_array()).into_iter().flatten() {
            for rec in sl.get("logRecords").and_then(|x| x.as_array()).into_iter().flatten() {
                let a = attrs(rec.get("attributes"));
                let name = a
                    .get("event.name")
                    .and_then(|x| x.as_str())
                    .map(String::from)
                    .or_else(|| rec.pointer("/body/stringValue").and_then(|x| x.as_str()).map(String::from))
                    .unwrap_or_else(|| "log".into());
                let esid = a.get("session.id").and_then(|x| x.as_str()).map(String::from);
                conn.execute(
                    "INSERT INTO otel_logs (ts, name, engine_session_id, attrs) VALUES (?1,?2,?3,?4)",
                    params![nanos_to_ms(rec.get("timeUnixNano")), name, esid, Value::Object(a).to_string()],
                )?;
                n += 1;
            }
        }
    }
    drop(conn);
    let _ = app.emit("harness://otel", json!({ "logs": n }));
    Ok(())
}

/// Settings file handed to `claude --settings`. Every hook posts its JSON
/// payload to the collector. `curl` ships with macOS, Linux and Windows 10+.
pub fn hooks_settings(port: u16) -> Value {
    let cmd = format!(
        "curl -s --max-time 2 -X POST -H 'Content-Type: application/json' --data-binary @- \"http://127.0.0.1:{port}/hook?h=$HARNESS_SESSION\" >/dev/null 2>&1 || true"
    );
    let entry = |matcher: bool| {
        let mut e = json!({ "hooks": [{ "type": "command", "command": cmd.clone(), "timeout": 5 }] });
        if matcher {
            e["matcher"] = json!("*");
        }
        e
    };
    json!({
        "hooks": {
            "SessionStart": [entry(false)],
            "UserPromptSubmit": [entry(false)],
            "PreToolUse": [entry(true)],
            "PostToolUse": [entry(true)],
            "Notification": [entry(false)],
            "Stop": [entry(false)],
            "SubagentStop": [entry(false)],
            "PreCompact": [entry(false)],
            "SessionEnd": [entry(false)]
        }
    })
}
