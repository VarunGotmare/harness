//! v0.4 features: projects, file viewer, integrations (plugins + MCP),
//! the mistake ledger, the Brain map and dictation.

use crate::db::{self, Db};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

type R<T> = anyhow::Result<T>;

// ---------------------------------------------------------------- projects

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub cwd: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub color: String,
    /// Brain note paths (relative to the brain folder) pinned to this project.
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default)]
    pub created_at: i64,
}

pub fn list_projects(db: &Db) -> R<Vec<Project>> {
    let c = db.lock().unwrap();
    let mut st = c.prepare("SELECT id, name, cwd, instructions, color, notes, created_at FROM projects ORDER BY created_at")?;
    let rows = st.query_map([], |r| {
        let notes: String = r.get(5)?;
        Ok(Project {
            id: r.get(0)?,
            name: r.get(1)?,
            cwd: r.get(2)?,
            instructions: r.get(3)?,
            color: r.get(4)?,
            notes: serde_json::from_str(&notes).unwrap_or_default(),
            created_at: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn get_project(db: &Db, id: &str) -> Option<Project> {
    list_projects(db).ok()?.into_iter().find(|p| p.id == id)
}

pub fn save_project(db: &Db, mut p: Project) -> R<Project> {
    if p.id.is_empty() {
        p.id = uuid::Uuid::new_v4().to_string();
    }
    if p.created_at == 0 {
        p.created_at = db::now_ms();
    }
    db.lock().unwrap().execute(
        "INSERT INTO projects (id, name, cwd, instructions, color, notes, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(id) DO UPDATE SET name=?2, cwd=?3, instructions=?4, color=?5, notes=?6",
        rusqlite::params![p.id, p.name, p.cwd, p.instructions, p.color, serde_json::to_string(&p.notes)?, p.created_at],
    )?;
    Ok(p)
}

pub fn delete_project(db: &Db, id: &str) -> R<()> {
    let c = db.lock().unwrap();
    c.execute("UPDATE sessions SET project_id = NULL WHERE project_id = ?1", [id])?;
    c.execute("DELETE FROM projects WHERE id = ?1", [id])?;
    Ok(())
}

/// The system-prompt block a project adds to each run: its instructions and pinned brain notes.
pub fn project_prompt(db: &Db, p: &Project) -> String {
    let mut s = String::new();
    if !p.instructions.trim().is_empty() {
        s.push_str(&format!("Project \"{}\" instructions from the user:\n{}\n", p.name, p.instructions.trim()));
    }
    let mut notes = vec![];
    for path in &p.notes {
        if let Ok(body) = crate::brain::note(db, path) {
            let body: String = body.chars().take(6000).collect();
            notes.push(format!("--- {path} ---\n{body}"));
        }
    }
    if !notes.is_empty() {
        s.push_str("\nNotes from the user's Second Brain pinned to this project:\n");
        s.push_str(&notes.join("\n\n"));
    }
    s
}

// ---------------------------------------------------------------- files

const HIDDEN: &[&str] = &[".git", ".DS_Store", "Thumbs.db"];

pub fn list_dir(path: &str) -> R<Vec<Value>> {
    let mut out = vec![];
    for e in std::fs::read_dir(path)? {
        let Ok(e) = e else { continue };
        let name = e.file_name().to_string_lossy().into_owned();
        if HIDDEN.contains(&name.as_str()) {
            continue;
        }
        let md = e.metadata().ok();
        let dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let heavy = ["node_modules", "target", "dist", "build", ".next", ".venv", "__pycache__"].contains(&name.as_str());
        out.push(json!({
            "name": name,
            "path": e.path().to_string_lossy(),
            "dir": dir,
            "size": md.as_ref().map(|m| m.len()).unwrap_or(0),
            "modified": md.and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0),
            "heavy": heavy,
        }));
    }
    out.sort_by(|a, b| {
        let (ad, bd) = (a["dir"].as_bool().unwrap_or(false), b["dir"].as_bool().unwrap_or(false));
        bd.cmp(&ad).then_with(|| {
            a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())
        })
    });
    Ok(out)
}

pub fn read_file(path: &str) -> R<Value> {
    let p = Path::new(path);
    let size = std::fs::metadata(p)?.len();
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let mime = match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "ico" => Some("image/x-icon"),
        _ => None,
    };
    if let Some(m) = mime {
        if size > 15_000_000 {
            return Ok(json!({ "kind": "binary", "size": size }));
        }
        let b = std::fs::read(p)?;
        return Ok(json!({ "kind": "image", "size": size, "data": format!("data:{m};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)) }));
    }
    const MAX: u64 = 2_000_000;
    let mut f = std::fs::File::open(p)?;
    let mut buf = vec![];
    use std::io::Read;
    (&mut f).take(MAX).read_to_end(&mut buf)?;
    if buf.iter().take(8000).any(|b| *b == 0) {
        return Ok(json!({ "kind": "binary", "size": size }));
    }
    Ok(json!({ "kind": "text", "size": size, "truncated": size > MAX, "text": String::from_utf8_lossy(&buf) }))
}

// ---------------------------------------------------------------- integrations

fn claude_bin(db: &Db) -> R<String> {
    crate::paths::resolve_binary(db, "claude").ok_or_else(|| anyhow::anyhow!("claude CLI not found"))
}

fn run_claude(db: &Db, args: &[&str]) -> R<String> {
    let bin = claude_bin(db)?;
    let mut c = crate::engine::base_command(&bin);
    c.args(args).stdin(std::process::Stdio::null());
    let out = c.output()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() && text.trim().is_empty() {
        anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(text)
}

/// Installed Claude Code plugins (`claude plugin list --json`).
pub fn plugin_list(db: &Db) -> R<Value> {
    let text = run_claude(db, &["plugin", "list", "--json"])?;
    Ok(serde_json::from_str(&text).unwrap_or(Value::Array(vec![])))
}

pub fn plugin_toggle(db: &Db, id: &str, enable: bool) -> R<String> {
    run_claude(db, &["plugin", if enable { "enable" } else { "disable" }, id])
}

/// `claude mcp list` health check (plain text, slow because it connects to each server).
pub fn mcp_health(db: &Db, cwd: Option<String>) -> R<Vec<Value>> {
    let bin = claude_bin(db)?;
    let mut c = crate::engine::base_command(&bin);
    c.args(["mcp", "list"]).stdin(std::process::Stdio::null());
    if let Some(d) = cwd.filter(|d| Path::new(d).is_dir()) {
        c.current_dir(d);
    }
    let out = c.output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(text
        .lines()
        .filter_map(|l| {
            let (name, rest) = l.split_once(": ")?;
            if name.contains(' ') && !name.starts_with("plugin:") {
                return None;
            }
            let (target, status) = rest.rsplit_once(" - ").unwrap_or((rest, ""));
            let ok = status.contains('✓') || status.to_lowercase().contains("connected") && !status.to_lowercase().contains("fail");
            Some(json!({ "name": name.trim(), "target": target.trim(), "status": status.trim(), "ok": ok }))
        })
        .collect())
}

/// What the most recent Claude run loaded: MCP servers, plugins, skills, agents.
pub fn last_loadout(db: &Db) -> R<Value> {
    let c = db.lock().unwrap();
    let v: Option<String> = c
        .query_row(
            "SELECT payload FROM events WHERE kind = 'init' AND payload LIKE '%\"extras\"%' ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .ok();
    Ok(v.and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("extras").cloned())
        .unwrap_or(Value::Null))
}

// ---------------------------------------------------------------- mistake ledger

/// Everything that went wrong in agent runs: failed tool calls, permission
/// denials and failed turns, newest first.
pub fn ledger(db: &Db, limit: i64) -> R<Vec<Value>> {
    let c = db.lock().unwrap();
    let mut out = vec![];
    let mut st = c.prepare(
        "SELECT r.session_id, r.ts, json_extract(u.payload, '$.name'), json_extract(u.payload, '$.input'),
                json_extract(r.payload, '$.content'), s.title, s.cwd, s.project_id
         FROM events r
         JOIN events u ON u.session_id = r.session_id AND u.kind = 'tool_use'
              AND json_extract(u.payload, '$.id') = json_extract(r.payload, '$.tool_use_id')
         JOIN sessions s ON s.id = r.session_id
         WHERE s.kind != 'imported' AND r.kind = 'tool_result' AND json_extract(r.payload, '$.is_error') = 1
         ORDER BY r.ts DESC LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        Ok(json!({
            "kind": "tool_error",
            "session_id": r.get::<_, String>(0)?,
            "ts": r.get::<_, i64>(1)?,
            "tool": r.get::<_, Option<String>>(2)?,
            "input": r.get::<_, Option<String>>(3)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
            "error": r.get::<_, Option<String>>(4)?.unwrap_or_default().chars().take(600).collect::<String>(),
            "title": r.get::<_, String>(5)?,
            "cwd": r.get::<_, String>(6)?,
            "project_id": r.get::<_, Option<String>>(7)?,
        }))
    })?;
    for r in rows.flatten() {
        out.push(r);
    }
    let mut st = c.prepare(
        "SELECT r.session_id, r.ts, r.payload, s.title, s.cwd, s.project_id FROM events r JOIN sessions s ON s.id = r.session_id
         WHERE s.kind != 'imported' AND r.kind = 'result' AND (json_extract(r.payload, '$.ok') = 0 OR json_array_length(json_extract(r.payload, '$.denials')) > 0)
         ORDER BY r.ts DESC LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        let p: Value = serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or(Value::Null);
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, p, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, Option<String>>(5)?))
    })?;
    for (sid, ts, p, title, cwd, pid) in rows.flatten() {
        if let Some(d) = p.get("denials").and_then(|d| d.as_array()).filter(|d| !d.is_empty()) {
            let names: HashSet<&str> = d.iter().filter_map(|x| x.as_str()).collect();
            for n in names {
                out.push(json!({ "kind": "denied", "session_id": sid, "ts": ts, "tool": n, "error": format!("{n} was blocked by the permission mode"), "title": title, "cwd": cwd, "project_id": pid }));
            }
        }
        if p.get("ok").and_then(|o| o.as_bool()) == Some(false) {
            out.push(json!({ "kind": "turn_failed", "session_id": sid, "ts": ts, "tool": null, "error": p.get("text").and_then(|t| t.as_str()).unwrap_or("Turn failed"), "title": title, "cwd": cwd, "project_id": pid }));
        }
    }
    out.sort_by_key(|v| -v["ts"].as_i64().unwrap_or(0));
    Ok(out)
}

// ---------------------------------------------------------------- brain map

fn stem(p: &str) -> String {
    Path::new(p).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Notes and the links between them ([[wikilinks]], relative .md links and `#/n/<id>` links).
pub fn brain_graph(db: &Db) -> R<Value> {
    let c = db.lock().unwrap();
    let mut st = c.prepare("SELECT path, title, kind, tags, body FROM brain_notes")?;
    let rows: Vec<(String, String, String, String, String)> = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
        .flatten()
        .collect();
    let by_stem: HashMap<String, String> = rows.iter().map(|r| (stem(&r.0), r.0.clone())).collect();
    let mut edges = HashSet::new();
    let mut nodes = vec![];
    for (path, title, kind, tags, body) in &rows {
        let topic = path.split('/').rev().nth(1).unwrap_or("").to_string();
        nodes.push(json!({ "id": path, "slug": stem(path), "title": title, "kind": kind, "tags": tags, "topic": topic }));
        let mut targets = vec![];
        for part in body.split("[[").skip(1) {
            if let Some(t) = part.split("]]").next() {
                targets.push(t.split('|').next().unwrap_or("").trim().to_string());
            }
        }
        for part in body.split("#/n/").skip(1) {
            targets.push(part.chars().take_while(|ch| ch.is_alphanumeric() || *ch == '-' || *ch == '_').collect());
        }
        for part in body.split("](").skip(1) {
            let t = part.split(')').next().unwrap_or("");
            if t.ends_with(".md") && !t.starts_with("http") {
                targets.push(stem(t));
            }
        }
        for t in targets {
            if let Some(to) = by_stem.get(&t) {
                if to != path {
                    let (a, b) = if path < to { (path.clone(), to.clone()) } else { (to.clone(), path.clone()) };
                    edges.insert((a, b));
                }
            }
        }
    }
    let edges: Vec<Value> = edges.into_iter().map(|(a, b)| json!([a, b])).collect();
    Ok(json!({ "nodes": nodes, "edges": edges }))
}

/// Every Second Brain tool call agents made, so the map can light up what each run used.
pub fn brain_usage(db: &Db) -> R<Vec<Value>> {
    let server = db::get_setting(&db.lock().unwrap(), "brain_mcp_server").filter(|s| !s.trim().is_empty());
    let c = db.lock().unwrap();
    let mut st = c.prepare(
        "SELECT e.session_id, e.ts, json_extract(e.payload, '$.name'), json_extract(e.payload, '$.input'), s.title
         FROM events e JOIN sessions s ON s.id = e.session_id
         WHERE s.kind != 'imported' AND e.kind = 'tool_use' AND (json_extract(e.payload, '$.name') LIKE '%Second_Brain%' OR json_extract(e.payload, '$.name') LIKE ?1)
         ORDER BY e.ts DESC LIMIT 2000",
    )?;
    let like = format!("mcp__{}__%", server.unwrap_or_else(|| "claude_ai_Second_Brain".into()));
    let rows = st.query_map([like], |r| {
        Ok(json!({
            "session_id": r.get::<_, String>(0)?,
            "ts": r.get::<_, i64>(1)?,
            "tool": r.get::<_, String>(2)?.rsplit("__").next().unwrap_or("").to_string(),
            "input": r.get::<_, Option<String>>(3)?.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
            "title": r.get::<_, String>(4)?,
        }))
    })?;
    Ok(rows.flatten().collect())
}

// ---------------------------------------------------------------- dictation

/// Starts macOS system dictation into the focused text field (Edit → Start Dictation).
/// It's on-device and private; it needs Dictation turned on in System Settings → Keyboard.
#[cfg(target_os = "macos")]
pub fn start_dictation(app: &tauri::AppHandle) -> R<()> {
    app.run_on_main_thread(|| unsafe {
        use objc2::runtime::{AnyClass, AnyObject, Sel};
        use objc2::{msg_send, sel};
        let Some(cls) = AnyClass::get(c"NSApplication") else { return };
        let ns_app: *mut AnyObject = msg_send![cls, sharedApplication];
        let action: Sel = sel!(startDictation:);
        let nil: *mut AnyObject = std::ptr::null_mut();
        let _: bool = msg_send![ns_app, sendAction: action, to: nil, from: nil];
    })?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn start_dictation(_app: &tauri::AppHandle) -> R<()> {
    anyhow::bail!("System dictation is only wired up on macOS. On Windows press Win+H.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let dir = std::env::temp_dir().join(format!("vzn-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        db::open(&dir.join("t.db")).unwrap()
    }

    #[test]
    fn ledger_finds_failed_tools_and_denials() {
        let d = temp_db();
        {
            let c = d.lock().unwrap();
            c.execute("INSERT INTO sessions (id, engine, title, cwd, status, created_at, updated_at) VALUES ('s1','claude','t','/tmp','done',1,1)", []).unwrap();
            db::insert_event(&c, "s1", "tool_use", &json!({"kind":"tool_use","id":"u1","name":"Edit","input":{"file_path":"/tmp/a"}})).unwrap();
            db::insert_event(&c, "s1", "tool_result", &json!({"kind":"tool_result","tool_use_id":"u1","content":"File has not been read yet","is_error":true})).unwrap();
            db::insert_event(&c, "s1", "tool_use", &json!({"kind":"tool_use","id":"u2","name":"Read","input":{}})).unwrap();
            db::insert_event(&c, "s1", "tool_result", &json!({"kind":"tool_result","tool_use_id":"u2","content":"ok","is_error":false})).unwrap();
            db::insert_event(&c, "s1", "result", &json!({"kind":"result","ok":true,"denials":["Bash","Bash"],"input":0,"output":0,"cache_read":0,"cache_write":0})).unwrap();
        }
        let l = ledger(&d, 50).unwrap();
        assert_eq!(l.len(), 2, "{l:?}");
        assert!(l.iter().any(|m| m["tool"] == "Edit" && m["kind"] == "tool_error"));
        assert!(l.iter().any(|m| m["tool"] == "Bash" && m["kind"] == "denied"));
    }

    #[test]
    fn brain_graph_links_notes() {
        let d = temp_db();
        {
            let c = d.lock().unwrap();
            for (p, body) in [("design/a.md", "see [[b]] and https://x/#/n/c"), ("ai/b.md", "plain"), ("ai/c.md", "[link](../design/a.md)")] {
                c.execute("INSERT INTO brain_notes (path, title, kind, tags, body) VALUES (?1, ?1, 'tool', '', ?2)", [p, body]).unwrap();
            }
        }
        let g = brain_graph(&d).unwrap();
        assert_eq!(g["nodes"].as_array().unwrap().len(), 3);
        assert_eq!(g["edges"].as_array().unwrap().len(), 2, "{g}");
    }

    #[test]
    fn projects_roundtrip_and_prompt() {
        let d = temp_db();
        let p = save_project(&d, Project { id: String::new(), name: "Site".into(), cwd: "/tmp".into(), instructions: "Use Astro".into(), color: String::new(), notes: vec![], created_at: 0 }).unwrap();
        assert_eq!(list_projects(&d).unwrap().len(), 1);
        assert!(project_prompt(&d, &p).contains("Use Astro"));
        delete_project(&d, &p.id).unwrap();
        assert!(list_projects(&d).unwrap().is_empty());
    }

    #[test]
    fn reads_files_and_dirs() {
        let dir = std::env::temp_dir().join(format!("vzn-fs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.txt"), "hello").unwrap();
        std::fs::write(dir.join("b.bin"), [0u8, 1, 2]).unwrap();
        let l = list_dir(dir.to_str().unwrap()).unwrap();
        assert_eq!(l[0]["name"], "sub");
        assert_eq!(read_file(dir.join("a.txt").to_str().unwrap()).unwrap()["text"], "hello");
        assert_eq!(read_file(dir.join("b.bin").to_str().unwrap()).unwrap()["kind"], "binary");
    }
}


/// Save a generated result into ~/Downloads/VZN. `src` is an http(s) URL (fetched with curl)
/// or a local file path (copied). Returns the saved path.
pub fn save_url(src: &str, name: Option<&str>) -> R<String> {
    let home = std::env::var("HOME").map_err(|_| anyhow::anyhow!("no HOME"))?;
    let dir = Path::new(&home).join("Downloads").join("VZN");
    std::fs::create_dir_all(&dir)?;
    let base = name
        .map(String::from)
        .or_else(|| src.split(['?', '#']).next().and_then(|u| u.rsplit('/').next()).map(String::from))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "result".into());
    let base: String = base.chars().map(|c| if c.is_alphanumeric() || ".-_".contains(c) { c } else { '_' }).collect();
    let mut dest = dir.join(&base);
    let mut n = 1;
    while dest.exists() {
        let (stem, ext) = base.rsplit_once('.').map(|(a, b)| (a.to_string(), format!(".{b}"))).unwrap_or((base.clone(), String::new()));
        dest = dir.join(format!("{stem}-{n}{ext}"));
        n += 1;
    }
    if src.starts_with("http://") || src.starts_with("https://") {
        let ok = std::process::Command::new("curl")
            .args(["-fsSL", "--max-time", "300", "-o"])
            .arg(&dest)
            .arg(src)
            .status()?
            .success();
        if !ok {
            let _ = std::fs::remove_file(&dest);
            anyhow::bail!("download failed");
        }
    } else {
        std::fs::copy(src, &dest)?;
    }
    Ok(dest.to_string_lossy().into_owned())
}

/// Whether a page can be shown inside VZN's run browser. Many sites refuse to be
/// framed (X-Frame-Options or CSP frame-ancestors); those open in the default browser.
pub fn frame_ok(url: &str) -> bool {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return false;
    }
    if url.contains("://localhost") || url.contains("://127.0.0.1") || url.contains("://0.0.0.0") {
        return true;
    }
    let Ok(o) = std::process::Command::new("curl").args(["-sSIL", "--max-time", "6", "-A", "Mozilla/5.0 VZN", url]).output() else {
        return true;
    };
    headers_allow_frame(&String::from_utf8_lossy(&o.stdout))
}

fn headers_allow_frame(raw: &str) -> bool {
    // Only the last response in a redirect chain counts.
    let last = raw.rsplit("\r\n\r\n").find(|b| b.trim_start().starts_with("HTTP")).unwrap_or(raw);
    for line in last.lines() {
        let l = line.to_ascii_lowercase();
        if let Some(v) = l.strip_prefix("x-frame-options:") {
            let v = v.trim();
            if v.starts_with("deny") || v.starts_with("sameorigin") {
                return false;
            }
        }
        if let Some(v) = l.strip_prefix("content-security-policy:") {
            if let Some(fa) = v.split(';').map(str::trim).find(|d| d.starts_with("frame-ancestors")) {
                if !fa.contains('*') {
                    return false;
                }
            }
        }
    }
    true
}

#[cfg(test)]
mod frame_tests {
    #[test]
    fn frame_headers() {
        assert!(!super::headers_allow_frame("HTTP/2 200\r\nx-frame-options: SAMEORIGIN\r\n\r\n"));
        assert!(!super::headers_allow_frame("HTTP/2 200\r\ncontent-security-policy: default-src 'self'; frame-ancestors 'self'\r\n\r\n"));
        assert!(super::headers_allow_frame("HTTP/2 301\r\nx-frame-options: DENY\r\n\r\nHTTP/2 200\r\ncontent-type: text/html\r\n\r\n"));
        assert!(super::headers_allow_frame("HTTP/2 200\r\ncontent-security-policy: frame-ancestors *\r\n\r\n"));
    }
}

// ---------- slash commands ----------

const BUILTIN: &[(&str, &str)] = &[
    ("compact", "Summarise the conversation so far to free up context"),
    ("context", "Show what's using the context window"),
    ("init", "Write a CLAUDE.md for this repo"),
    ("review", "Review the current changes"),
    ("security-review", "Security review of the pending changes"),
    ("code-review", "Review the diff for bugs"),
    ("simplify", "Clean up the changed code"),
    ("usage", "Plan usage"),
    ("cost", "Cost of this session"),
    ("mcp", "MCP servers and their status"),
    ("goal", "Set a goal for this session"),
    ("recap", "Recap of this session"),
    ("insights", "Insights about how you work with Claude"),
    ("debug", "Debug a problem step by step"),
    ("verify", "Verify the change works"),
    ("loop", "Run a prompt on a loop"),
    ("batch", "Run a task across many files in parallel"),
    ("advisor", "Ask a stronger model for advice"),
    ("list-agents", "List the agents you can use"),
    ("reload-plugins", "Reload plugins"),
    ("reload-skills", "Reload skills"),
];
// Interactive terminal commands that make no sense in a headless run.
const TERMINAL_ONLY: &[&str] = &["clear", "color", "config", "theme", "model", "fast", "focus", "rename", "exit", "login", "logout", "vim", "terminal-setup", "resume", "output-style", "effort", "autocompact", "import", "custom-theme", "fireworks", "statusline", "ide", "permissions", "agents", "hooks", "memory", "doctor", "team-onboarding", "skill-doctor"];

fn frontmatter_desc(path: &Path) -> Option<String> {
    let t = std::fs::read_to_string(path).ok()?;
    let rest = t.strip_prefix("---")?;
    let front = &rest[..rest.find("\n---")?];
    let mut out = String::new();
    let mut on = false;
    for l in front.lines() {
        if let Some(v) = l.strip_prefix("description:") {
            out = v.trim().trim_matches('"').trim_matches('>').trim_matches('|').trim().to_string();
            on = true;
        } else if on && l.starts_with(' ') {
            out = format!("{out} {}", l.trim());
        } else {
            on = false;
        }
    }
    Some(out.trim().to_string()).filter(|s| !s.is_empty())
}

fn scan_commands(dir: &Path, prefix: &str, kind: &str, out: &mut HashMap<String, (String, String)>) {
    // skills/<name>/SKILL.md
    if let Ok(rd) = std::fs::read_dir(dir.join("skills")) {
        for e in rd.filter_map(Result::ok) {
            let f = e.path().join("SKILL.md");
            if let Some(d) = frontmatter_desc(&f) {
                out.insert(format!("{prefix}{}", e.file_name().to_string_lossy()), (d, kind.into()));
            }
        }
    }
    // commands/<name>.md (one level of folders becomes name:sub)
    if let Ok(rd) = std::fs::read_dir(dir.join("commands")) {
        for e in rd.filter_map(Result::ok) {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("md") {
                let n = p.file_stem().unwrap().to_string_lossy();
                out.insert(format!("{prefix}{n}"), (frontmatter_desc(&p).unwrap_or_default(), kind.into()));
            }
        }
    }
}

/// Everything you can type after "/" in a run: built-ins that work headless, your
/// skills and commands, the project's, and every plugin's, with descriptions.
pub fn slash_commands(db: &Db, cwd: Option<&str>) -> R<Vec<Value>> {
    let load = last_loadout(db)?;
    let names: Vec<String> = load["slash_commands"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let terminal: HashSet<String> = load["terminal_slash_commands"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut desc: HashMap<String, (String, String)> = HashMap::new();
    for (n, d) in BUILTIN {
        desc.insert((*n).into(), ((*d).into(), "built-in".into()));
    }
    let home = std::env::var("HOME").unwrap_or_default();
    scan_commands(&Path::new(&home).join(".claude"), "", "yours", &mut desc);
    if let Some(c) = cwd {
        scan_commands(&Path::new(c).join(".claude"), "", "project", &mut desc);
    }
    for p in load["plugins"].as_array().into_iter().flatten() {
        let (Some(name), Some(path)) = (p["name"].as_str(), p["path"].as_str()) else { continue };
        if path == "builtin" {
            continue;
        }
        scan_commands(Path::new(path), &format!("{name}:"), "plugin", &mut desc);
    }
    let mut all: Vec<String> = names;
    for k in desc.keys() {
        if !all.contains(k) && desc[k].1 != "built-in" {
            all.push(k.clone());
        }
    }
    let mut out: Vec<Value> = all
        .into_iter()
        .filter(|n| !terminal.contains(n) && !TERMINAL_ONLY.contains(&n.as_str()))
        .map(|n| {
            let (d, kind) = desc.get(&n).cloned().unwrap_or_else(|| (String::new(), if n.contains(':') { "plugin".into() } else { "skill".into() }));
            json!({ "name": n, "description": d, "kind": kind })
        })
        .collect();
    let rank = |k: &str| match k { "project" => 0, "yours" => 1, "built-in" => 2, "skill" => 3, _ => 4 };
    out.sort_by(|a, b| rank(a["kind"].as_str().unwrap()).cmp(&rank(b["kind"].as_str().unwrap())).then(a["name"].as_str().cmp(&b["name"].as_str())));
    Ok(out)
}


/// Per-folder progress for the City view: one building per project folder.
pub fn city_stats(db: &Db) -> R<Vec<Value>> {
    let c = db.lock().unwrap();
    let mut st = c.prepare(
        "SELECT s.cwd, s.project_id, COUNT(DISTINCT s.id), SUM(s.status = 'running'), MAX(s.updated_at), SUM(s.cost_usd),
                (SELECT COUNT(*) FROM file_touches f JOIN sessions s2 ON s2.id = f.session_id WHERE s2.cwd = s.cwd AND s2.kind != 'imported' AND f.tool IN ('Edit','MultiEdit','NotebookEdit')),
                (SELECT COUNT(*) FROM file_touches f JOIN sessions s2 ON s2.id = f.session_id WHERE s2.cwd = s.cwd AND s2.kind != 'imported' AND f.tool = 'Write'),
                (SELECT COUNT(DISTINCT f.path) FROM file_touches f JOIN sessions s2 ON s2.id = f.session_id WHERE s2.cwd = s.cwd AND s2.kind != 'imported'),
                (SELECT COUNT(*) FROM events e JOIN sessions s3 ON s3.id = e.session_id WHERE s3.cwd = s.cwd AND s3.kind != 'imported' AND e.kind = 'tool_use')
         FROM sessions s WHERE s.kind != 'imported' GROUP BY s.cwd ORDER BY MAX(s.updated_at) DESC LIMIT 40",
    )?;
    let rows = st.query_map([], |r| {
        Ok(json!({
            "cwd": r.get::<_, String>(0)?, "project_id": r.get::<_, Option<String>>(1)?, "runs": r.get::<_, i64>(2)?,
            "running": r.get::<_, Option<i64>>(3)?.unwrap_or(0), "last": r.get::<_, Option<i64>>(4)?.unwrap_or(0),
            "cost": r.get::<_, Option<f64>>(5)?.unwrap_or(0.0), "edits": r.get::<_, i64>(6)?, "writes": r.get::<_, i64>(7)?,
            "files": r.get::<_, i64>(8)?, "tools": r.get::<_, i64>(9)?
        }))
    })?;
    Ok(rows.filter_map(Result::ok).collect())
}
