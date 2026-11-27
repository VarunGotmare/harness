//! Bring your Claude Code history into VZN: every session transcript under
//! `~/.claude/projects/<folder>/<session>.jsonl` becomes a VZN run you can read and
//! continue (follow-ups resume the same Claude Code session).

use crate::db::{self, SessionRow};
use crate::engine::{self, NormEvent};
use crate::runner::Runner;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn projects_dir() -> PathBuf {
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_else(|_| ".".into());
    std::env::var("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|_| Path::new(&home).join(".claude")).join("projects")
}

/// "2026-11-27T05:13:28.123Z" -> epoch ms (UTC).
pub fn iso_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 19 {
        return None;
    }
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let ms = if b.get(19) == Some(&b'.') { s[20..].chars().take_while(|c| c.is_ascii_digit()).take(3).collect::<String>().parse::<i64>().unwrap_or(0) } else { 0 };
    // days from civil (Howard Hinnant)
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

/// The words you typed, or None for injected/meta lines.
fn prompt_of(v: &Value) -> Option<String> {
    if v.get("isMeta").and_then(|x| x.as_bool()) == Some(true) || v.get("isSidechain").and_then(|x| x.as_bool()) == Some(true) {
        return None;
    }
    let c = v.pointer("/message/content")?;
    let text = match c {
        Value::String(s) => s.clone(),
        Value::Array(a) => {
            if a.iter().any(|b| b["type"] == "tool_result") {
                return None;
            }
            a.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n")
        }
        _ => return None,
    };
    let t = text.trim();
    if t.is_empty() || t.starts_with("<local-command") || t.starts_with("Caveat:") || t.starts_with("<system-reminder>") {
        return None;
    }
    // Slash commands are stored as tags; show them the way you typed them.
    if let Some(name) = between(t, "<command-name>", "</command-name>") {
        let args = between(t, "<command-args>", "</command-args>").unwrap_or_default();
        return Some(format!("{} {}", name.trim(), args.trim()).trim().to_string());
    }
    Some(t.to_string())
}

fn between(s: &str, a: &str, b: &str) -> Option<String> {
    let i = s.find(a)? + a.len();
    let j = s[i..].find(b)? + i;
    Some(s[i..j].to_string())
}

pub struct Report {
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
}

pub fn run(runner: &Arc<Runner>, on_progress: impl Fn(usize, usize)) -> anyhow::Result<Report> {
    let root = projects_dir();
    let mut files: Vec<PathBuf> = vec![];
    if let Ok(rd) = std::fs::read_dir(&root) {
        for d in rd.filter_map(Result::ok).filter(|d| d.path().is_dir()) {
            if let Ok(inner) = std::fs::read_dir(d.path()) {
                files.extend(inner.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.extension().and_then(|x| x.to_str()) == Some("jsonl")));
            }
        }
    }
    let projects = crate::extra::list_projects(&runner.db).unwrap_or_default();
    let eng = engine::get("claude").unwrap();
    let mut rep = Report { imported: 0, updated: 0, skipped: 0 };
    let total = files.len();
    for (i, f) in files.iter().enumerate() {
        on_progress(i, total);
        let esid = f.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let mtime = std::fs::metadata(f).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
        let existing = { db::session_by_engine_id(&runner.db.lock().unwrap(), &esid) };
        let existing = existing.and_then(|id| db::get_session(&runner.db.lock().unwrap(), &id).ok().flatten());
        if let Some(e) = &existing {
            // Runs VZN started already have their events; imported ones refresh when the file grew.
            if e.kind != "imported" || e.updated_at >= mtime {
                rep.skipped += 1;
                continue;
            }
        }
        let Ok(file) = std::fs::File::open(f) else { continue };
        let mut evs: Vec<(i64, NormEvent)> = vec![];
        let (mut cwd, mut model, mut title, mut first, mut last) = (String::new(), None::<String>, None::<String>, 0i64, 0i64);
        let (mut ti, mut to, mut tcr, mut tcw, mut turns) = (0i64, 0i64, 0i64, 0i64, 0i64);
        let mut seen = std::collections::HashSet::new();
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            let ts = v["timestamp"].as_str().and_then(iso_ms).unwrap_or(last);
            match v["type"].as_str().unwrap_or("") {
                "summary" => { if title.is_none() { title = v["summary"].as_str().map(String::from); } continue; }
                "custom-title" | "ai-title" => { title = v["title"].as_str().or(v["customTitle"].as_str()).map(String::from).or(title); continue; }
                "user" | "assistant" => {}
                _ => continue,
            }
            if v.get("isSidechain").and_then(|x| x.as_bool()) == Some(true) {
                continue;
            }
            if cwd.is_empty() {
                cwd = v["cwd"].as_str().unwrap_or("").to_string();
            }
            if first == 0 { first = ts; }
            last = ts.max(last);
            if v["type"] == "user" {
                if let Some(p) = prompt_of(&v) {
                    turns += 1;
                    evs.push((ts, NormEvent::UserPrompt { text: p }));
                    continue;
                }
            }
            if v["type"] == "assistant" {
                if let Some(m) = v.pointer("/message/model").and_then(|m| m.as_str()).filter(|m| !m.starts_with('<')) {
                    model = Some(m.to_string());
                }
            }
            for ev in eng.parse_line(&line) {
                match &ev {
                    NormEvent::Usage { message_id, input, output, cache_read, cache_write } => {
                        if !seen.insert(message_id.clone()) { continue; }
                        ti += input; to += output; tcr += cache_read; tcw += cache_write;
                    }
                    NormEvent::Stderr { .. } | NormEvent::Raw { .. } => continue,
                    _ => {}
                }
                evs.push((ts, ev));
            }
        }
        if turns == 0 || cwd.is_empty() {
            rep.skipped += 1;
            continue;
        }
        let first_prompt = evs.iter().find_map(|(_, e)| if let NormEvent::UserPrompt { text } = e { Some(text.clone()) } else { None }).unwrap_or_default();
        let id = existing.as_ref().map(|e| e.id.clone()).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let row = SessionRow {
            id: id.clone(),
            engine: "claude".into(),
            engine_session_id: Some(esid.clone()),
            title: title.unwrap_or_else(|| crate::runner::make_title(&first_prompt)),
            cwd: cwd.clone(),
            model,
            permission_mode: None,
            status: "done".into(),
            created_at: first,
            // The file time, so an unchanged transcript is skipped on the next launch.
            updated_at: last.max(mtime),
            cost_usd: 0.0,
            input_tokens: ti,
            output_tokens: to,
            cache_read_tokens: tcr,
            cache_write_tokens: tcw,
            turns,
            duration_ms: (last - first).max(0),
            project_id: projects.iter().find(|p| p.cwd == cwd).map(|p| p.id.clone()),
            parent_id: None,
            kind: "imported".into(),
            agent: None,
        };
        {
            let c = runner.db.lock().unwrap();
            if existing.is_some() {
                let _ = c.execute("DELETE FROM sessions WHERE id = ?1", [&id]);
                let _ = c.execute("DELETE FROM events WHERE session_id = ?1", [&id]);
                let _ = c.execute("DELETE FROM file_touches WHERE session_id = ?1", [&id]);
            }
            db::insert_session(&c, &row)?;
        }
        for (ts, ev) in &evs {
            runner.import_event(&id, *ts, ev);
        }
        if existing.is_some() { rep.updated += 1 } else { rep.imported += 1 }
    }
    backfill_touches(&runner.db.lock().unwrap());
    on_progress(total, total);
    Ok(rep)
}

/// Files that imported sessions read, edited and wrote, so the City, Files and the
/// project pages count history too. Only fills sessions that have no touches yet.
pub fn backfill_touches(c: &rusqlite::Connection) {
    let _ = c.execute(
        "INSERT INTO file_touches (session_id, ts, path, tool)
         SELECT e.session_id, e.ts,
                COALESCE(json_extract(e.payload, '$.input.file_path'), json_extract(e.payload, '$.input.notebook_path')),
                json_extract(e.payload, '$.name')
         FROM events e JOIN sessions s ON s.id = e.session_id
         WHERE s.kind = 'imported' AND e.kind = 'tool_use'
           AND json_extract(e.payload, '$.name') IN ('Read','Edit','MultiEdit','Write','NotebookEdit')
           AND COALESCE(json_extract(e.payload, '$.input.file_path'), json_extract(e.payload, '$.input.notebook_path')) IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM file_touches f WHERE f.session_id = e.session_id)",
        [],
    );
}

#[cfg(test)]
mod tests {
    #[test]
    fn backfill() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE sessions (id TEXT, kind TEXT); CREATE TABLE events (session_id TEXT, ts INTEGER, kind TEXT, payload TEXT);
            CREATE TABLE file_touches (session_id TEXT, ts INTEGER, path TEXT, tool TEXT);
            INSERT INTO sessions VALUES ('a','imported'),('b','run');
            INSERT INTO events VALUES ('a',1,'tool_use','{\"kind\":\"tool_use\",\"name\":\"Edit\",\"input\":{\"file_path\":\"/x/y.ts\"}}'),
              ('a',2,'tool_use','{\"kind\":\"tool_use\",\"name\":\"Bash\",\"input\":{\"command\":\"ls\"}}'),
              ('b',3,'tool_use','{\"kind\":\"tool_use\",\"name\":\"Write\",\"input\":{\"file_path\":\"/z\"}}');").unwrap();
        super::backfill_touches(&c);
        super::backfill_touches(&c);
        let n: i64 = c.query_row("SELECT COUNT(*) FROM file_touches WHERE session_id='a' AND tool='Edit' AND path='/x/y.ts'", [], |r| r.get(0)).unwrap();
        let all: i64 = c.query_row("SELECT COUNT(*) FROM file_touches", [], |r| r.get(0)).unwrap();
        assert_eq!((n, all), (1, 1));
    }
    #[test]
    fn iso() {
        assert_eq!(super::iso_ms("1970-01-01T00:00:01.500Z"), Some(1500));
        assert_eq!(super::iso_ms("2026-11-27T05:13:28.123Z"), Some(1795756408123));
    }
}
