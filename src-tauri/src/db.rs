//! SQLite store. One file in the app data dir holds sessions, the normalized
//! event stream, hook events, OpenTelemetry data, file touches and the brain index.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub type Db = Arc<Mutex<Connection>>;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn open(path: &Path) -> anyhow::Result<Db> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            engine TEXT NOT NULL,
            engine_session_id TEXT,
            title TEXT NOT NULL,
            cwd TEXT NOT NULL,
            model TEXT,
            permission_mode TEXT,
            status TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            cost_usd REAL NOT NULL DEFAULT 0,
            input_tokens INTEGER NOT NULL DEFAULT 0,
            output_tokens INTEGER NOT NULL DEFAULT 0,
            cache_read_tokens INTEGER NOT NULL DEFAULT 0,
            cache_write_tokens INTEGER NOT NULL DEFAULT 0,
            turns INTEGER NOT NULL DEFAULT 0,
            duration_ms INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            ts INTEGER NOT NULL,
            kind TEXT NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);

        CREATE TABLE IF NOT EXISTS hook_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            engine_session_id TEXT,
            ts INTEGER NOT NULL,
            event_name TEXT,
            tool_name TEXT,
            payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS hook_session ON hook_events(session_id, id);

        CREATE TABLE IF NOT EXISTS file_touches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            ts INTEGER NOT NULL,
            path TEXT NOT NULL,
            tool TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS touches_path ON file_touches(path);

        CREATE TABLE IF NOT EXISTS metrics (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            name TEXT NOT NULL,
            value REAL NOT NULL,
            engine_session_id TEXT,
            attrs TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS metrics_name ON metrics(name, ts);

        CREATE TABLE IF NOT EXISTS otel_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            name TEXT NOT NULL,
            engine_session_id TEXT,
            attrs TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            cwd TEXT NOT NULL,
            instructions TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '[]',
            created_at INTEGER NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS brain_notes USING fts5(
            path UNINDEXED, title, kind, tags, body
        );
        "#,
    )?;
    // v0.4: runs can belong to a project.
    let has_project: bool = conn
        .prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'project_id'")?
        .exists([])?;
    if !has_project {
        conn.execute("ALTER TABLE sessions ADD COLUMN project_id TEXT", [])?;
    }
    // v0.6: orchestrated threads, run kinds, agents.
    for (col, ty) in [("parent_id", "TEXT"), ("kind", "TEXT NOT NULL DEFAULT 'run'"), ("agent", "TEXT")] {
        let has: bool = conn
            .prepare(&format!("SELECT 1 FROM pragma_table_info('sessions') WHERE name = '{col}'"))?
            .exists([])?;
        if !has {
            conn.execute(&format!("ALTER TABLE sessions ADD COLUMN {col} {ty}"), [])?;
        }
    }
    Ok(Arc::new(Mutex::new(conn)))
}

#[derive(Serialize, Clone, Debug)]
pub struct SessionRow {
    pub id: String,
    pub engine: String,
    pub engine_session_id: Option<String>,
    pub title: String,
    pub cwd: String,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub turns: i64,
    pub duration_ms: i64,
    pub project_id: Option<String>,
    /// The orchestrator that started this run, if any.
    pub parent_id: Option<String>,
    /// "run", "orchestrator" or "imported".
    pub kind: String,
    /// Claude Code agent the run uses, if any.
    pub agent: Option<String>,
}

const SESSION_COLS: &str = "id, engine, engine_session_id, title, cwd, model, permission_mode, status, created_at, updated_at, cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, turns, duration_ms, project_id, parent_id, kind, agent";

fn row_to_session(r: &rusqlite::Row) -> rusqlite::Result<SessionRow> {
    Ok(SessionRow {
        id: r.get(0)?,
        engine: r.get(1)?,
        engine_session_id: r.get(2)?,
        title: r.get(3)?,
        cwd: r.get(4)?,
        model: r.get(5)?,
        permission_mode: r.get(6)?,
        status: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        cost_usd: r.get(10)?,
        input_tokens: r.get(11)?,
        output_tokens: r.get(12)?,
        cache_read_tokens: r.get(13)?,
        cache_write_tokens: r.get(14)?,
        turns: r.get(15)?,
        duration_ms: r.get(16)?,
        project_id: r.get(17)?,
        parent_id: r.get(18)?,
        kind: r.get::<_, Option<String>>(19)?.unwrap_or_else(|| "run".into()),
        agent: r.get(20)?,
    })
}

pub fn insert_session(c: &Connection, s: &SessionRow) -> rusqlite::Result<()> {
    c.execute(
        &format!("INSERT INTO sessions ({SESSION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)"),
        params![
            s.id, s.engine, s.engine_session_id, s.title, s.cwd, s.model, s.permission_mode, s.status,
            s.created_at, s.updated_at, s.cost_usd, s.input_tokens, s.output_tokens,
            s.cache_read_tokens, s.cache_write_tokens, s.turns, s.duration_ms, s.project_id, s.parent_id, s.kind, s.agent
        ],
    )?;
    Ok(())
}

pub fn get_session(c: &Connection, id: &str) -> rusqlite::Result<Option<SessionRow>> {
    c.query_row(
        &format!("SELECT {SESSION_COLS} FROM sessions WHERE id = ?1"),
        [id],
        row_to_session,
    )
    .optional()
}

pub fn list_sessions(c: &Connection) -> rusqlite::Result<Vec<SessionRow>> {
    let mut st = c.prepare(&format!(
        "SELECT {SESSION_COLS} FROM sessions ORDER BY updated_at DESC LIMIT 500"
    ))?;
    let rows = st.query_map([], row_to_session)?;
    rows.collect()
}

pub fn session_by_engine_id(c: &Connection, esid: &str) -> Option<String> {
    c.query_row(
        "SELECT id FROM sessions WHERE engine_session_id = ?1",
        [esid],
        |r| r.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

pub fn insert_event(c: &Connection, session_id: &str, kind: &str, payload: &Value) -> rusqlite::Result<i64> {
    c.execute(
        "INSERT INTO events (session_id, ts, kind, payload) VALUES (?1, ?2, ?3, ?4)",
        params![session_id, now_ms(), kind, payload.to_string()],
    )?;
    Ok(c.last_insert_rowid())
}

#[derive(Serialize)]
pub struct EventRow {
    pub id: i64,
    pub session_id: String,
    pub ts: i64,
    pub kind: String,
    pub payload: Value,
}

pub fn events_for(c: &Connection, session_id: &str) -> rusqlite::Result<Vec<EventRow>> {
    let mut st = c.prepare(
        "SELECT id, session_id, ts, kind, payload FROM events WHERE session_id = ?1 ORDER BY id",
    )?;
    let rows = st.query_map([session_id], |r| {
        let p: String = r.get(4)?;
        Ok(EventRow {
            id: r.get(0)?,
            session_id: r.get(1)?,
            ts: r.get(2)?,
            kind: r.get(3)?,
            payload: serde_json::from_str(&p).unwrap_or(Value::Null),
        })
    })?;
    rows.collect()
}

#[derive(Serialize)]
pub struct HookRow {
    pub id: i64,
    pub session_id: Option<String>,
    pub ts: i64,
    pub event_name: Option<String>,
    pub tool_name: Option<String>,
}

pub fn recent_hooks(c: &Connection, limit: i64) -> rusqlite::Result<Vec<HookRow>> {
    let mut st = c.prepare(
        "SELECT id, session_id, ts, event_name, tool_name FROM hook_events ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        Ok(HookRow {
            id: r.get(0)?,
            session_id: r.get(1)?,
            ts: r.get(2)?,
            event_name: r.get(3)?,
            tool_name: r.get(4)?,
        })
    })?;
    rows.collect()
}

#[derive(Serialize)]
pub struct FileStat {
    pub path: String,
    pub reads: i64,
    pub edits: i64,
    pub writes: i64,
    pub last_ts: i64,
}

pub fn file_stats(c: &Connection, session_id: Option<&str>) -> rusqlite::Result<Vec<FileStat>> {
    let sql = "SELECT path,
            SUM(CASE WHEN tool IN ('Read','NotebookRead') THEN 1 ELSE 0 END),
            SUM(CASE WHEN tool IN ('Edit','MultiEdit','NotebookEdit') THEN 1 ELSE 0 END),
            SUM(CASE WHEN tool = 'Write' THEN 1 ELSE 0 END),
            MAX(ts)
        FROM file_touches WHERE (?1 IS NOT NULL AND session_id = ?1) OR (?1 IS NULL AND session_id NOT IN (SELECT id FROM sessions WHERE kind = 'imported'))
        GROUP BY path ORDER BY path";
    let mut st = c.prepare(sql)?;
    let rows = st.query_map([session_id], |r| {
        Ok(FileStat {
            path: r.get(0)?,
            reads: r.get(1)?,
            edits: r.get(2)?,
            writes: r.get(3)?,
            last_ts: r.get(4)?,
        })
    })?;
    rows.collect()
}

#[derive(Serialize)]
pub struct Totals {
    pub sessions: i64,
    pub running: i64,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub files_touched: i64,
    pub hook_events: i64,
    pub otel_points: i64,
    pub cost_today_usd: f64,
}

pub fn totals(c: &Connection) -> rusqlite::Result<Totals> {
    let day_start = now_ms() - (now_ms() % 86_400_000);
    let (sessions, running, cost, i, o, cr): (i64, i64, f64, i64, i64, i64) = c.query_row(
        "SELECT COUNT(*), COALESCE(SUM(status='running'),0), COALESCE(SUM(cost_usd),0), COALESCE(SUM(input_tokens),0), COALESCE(SUM(output_tokens),0), COALESCE(SUM(cache_read_tokens),0) FROM sessions WHERE kind != 'imported'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )?;
    let cost_today: f64 = c.query_row(
        "SELECT COALESCE(SUM(cost_usd),0) FROM sessions WHERE updated_at >= ?1 AND kind != 'imported'",
        [day_start],
        |r| r.get(0),
    )?;
    let files: i64 = c.query_row("SELECT COUNT(DISTINCT path) FROM file_touches", [], |r| r.get(0))?;
    let hooks: i64 = c.query_row("SELECT COUNT(*) FROM hook_events", [], |r| r.get(0))?;
    let otel: i64 = c.query_row(
        "SELECT (SELECT COUNT(*) FROM metrics) + (SELECT COUNT(*) FROM otel_logs)",
        [],
        |r| r.get(0),
    )?;
    Ok(Totals {
        sessions,
        running,
        cost_usd: cost,
        input_tokens: i,
        output_tokens: o,
        cache_read_tokens: cr,
        files_touched: files,
        hook_events: hooks,
        otel_points: otel,
        cost_today_usd: cost_today,
    })
}

pub fn get_setting(c: &Connection, key: &str) -> Option<String> {
    c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
        .optional()
        .ok()
        .flatten()
}

pub fn set_setting(c: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}
