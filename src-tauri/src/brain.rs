//! Second Brain integration.
//! 1. Local index: point the app at your local clone of the second-brain repo
//!    and it indexes every markdown note into SQLite FTS5 for instant search.
//! 2. Agent actions: capture, brief and log run as normal Claude Code sessions
//!    that use your Second Brain MCP connector, so writes go through the same
//!    rules (search first, one note per item) as every other agent.

use crate::db::Db;
use rusqlite::params;
use serde::Serialize;
use std::path::Path;
use walkdir::WalkDir;

#[derive(Serialize)]
pub struct Hit {
    pub path: String,
    pub title: String,
    pub kind: String,
    pub snippet: String,
}

pub fn reindex(db: &Db, dir: &str) -> anyhow::Result<usize> {
    let root = Path::new(dir);
    if !root.is_dir() {
        anyhow::bail!("brain folder not found: {dir}");
    }
    let mut notes = vec![];
    for e in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            !(n.starts_with('.') || n == "node_modules" || n == "dist" || n == "target")
        })
        .filter_map(Result::ok)
    {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("md") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(p) else { continue };
        let rel = p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/");
        let (title, kind, tags) = parse_meta(&text, &rel);
        notes.push((rel, title, kind, tags, text));
    }
    let mut c = db.lock().unwrap();
    let tx = c.transaction()?;
    tx.execute("DELETE FROM brain_notes", [])?;
    for (path, title, kind, tags, body) in &notes {
        tx.execute(
            "INSERT INTO brain_notes (path, title, kind, tags, body) VALUES (?1,?2,?3,?4,?5)",
            params![path, title, kind, tags, body],
        )?;
    }
    tx.commit()?;
    Ok(notes.len())
}

fn parse_meta(text: &str, rel: &str) -> (String, String, String) {
    let mut title = String::new();
    let mut kind = String::new();
    let mut tags = String::new();
    for line in text.lines().take(40) {
        let l = line.trim();
        if title.is_empty() {
            if let Some(t) = l.strip_prefix("# ") {
                title = t.trim().to_string();
            } else if let Some(t) = l.strip_prefix("title:") {
                title = t.trim().trim_matches('"').to_string();
            }
        }
        if kind.is_empty() {
            if let Some(k) = l.strip_prefix("kind:") {
                kind = k.split('·').next().unwrap_or("").trim().to_string();
            }
        }
        if tags.is_empty() {
            if let Some(t) = l.strip_prefix("tags:") {
                tags = t.trim().trim_matches(|c| c == '[' || c == ']').to_string();
            }
        }
    }
    if title.is_empty() {
        title = Path::new(rel)
            .file_stem()
            .map(|s| s.to_string_lossy().replace('-', " "))
            .unwrap_or_default();
    }
    (title, kind, tags)
}

pub fn search(db: &Db, q: &str) -> anyhow::Result<Vec<Hit>> {
    let fts: String = q
        .split_whitespace()
        .map(|t| t.chars().filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_').collect::<String>())
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\"*"))
        .collect::<Vec<_>>()
        .join(" ");
    let c = db.lock().unwrap();
    let mut out = vec![];
    if fts.is_empty() {
        let mut st = c.prepare("SELECT path, title, kind, substr(body, 1, 160) FROM brain_notes LIMIT 40")?;
        let rows = st.query_map([], |r| {
            Ok(Hit { path: r.get(0)?, title: r.get(1)?, kind: r.get(2)?, snippet: r.get(3)? })
        })?;
        for r in rows {
            out.push(r?);
        }
        return Ok(out);
    }
    let mut st = c.prepare(
        "SELECT path, title, kind, snippet(brain_notes, 4, '«', '»', '…', 14)
         FROM brain_notes WHERE brain_notes MATCH ?1 ORDER BY rank LIMIT 40",
    )?;
    let rows = st.query_map([fts], |r| {
        Ok(Hit { path: r.get(0)?, title: r.get(1)?, kind: r.get(2)?, snippet: r.get(3)? })
    })?;
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn note(db: &Db, path: &str) -> anyhow::Result<String> {
    let c = db.lock().unwrap();
    Ok(c.query_row("SELECT body FROM brain_notes WHERE path = ?1", [path], |r| r.get(0))?)
}

pub fn count(db: &Db) -> i64 {
    db.lock()
        .unwrap()
        .query_row("SELECT COUNT(*) FROM brain_notes", [], |r| r.get(0))
        .unwrap_or(0)
}

pub const TASTE_PROMPT: &str = "The user keeps a Second Brain (an MCP connector with get_taste_profile, get_briefing, search and recall_ideas). \
Before any UI, visual or design work, call get_taste_profile and follow it; when starting work on a project call get_briefing first. \
Prefer libraries, references and looks the user has saved over generic defaults, and say which saved note you drew from.";

pub fn capture_prompt(text: &str) -> String {
    format!(
        "Save this to my second brain using the Second Brain connector. Search first: if a note already covers it, extend that note with update_note; otherwise capture one new note per item. Reply with what you filed.\n\nItem:\n{text}"
    )
}

pub fn brief_prompt(about: &str) -> String {
    format!(
        "Call my Second Brain get_briefing for: {about}. Then give me a short brief: where it's at, the bits of my taste that apply, and the saved notes worth using (with ids). Don't change any files."
    )
}

pub const LOG_PROMPT: &str = "Log this session's work to my second brain with log_project: what was built or changed, decisions made, next steps, and any mistakes worth turning into checks. Reply with what you logged.";

#[cfg(test)]
mod tests {
    #[test]
    fn indexes_and_searches() {
        let dir = std::env::temp_dir().join("harness-brain-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("topics/design")).unwrap();
        std::fs::write(
            dir.join("topics/design/strawhat.md"),
            "# Strawhat homelab dashboard\nkind: style-ref · type: bookmark\ntags: ui, data-viz\n\nDark minimal dashboard with serif headings and mono stats.",
        )
        .unwrap();
        let db = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        assert_eq!(super::reindex(&db, dir.to_str().unwrap()).unwrap(), 1);
        let hits = super::search(&db, "serif dash").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "Strawhat homelab dashboard");
        assert_eq!(hits[0].kind, "style-ref");
        assert!(hits[0].snippet.contains('«'));
    }
}
