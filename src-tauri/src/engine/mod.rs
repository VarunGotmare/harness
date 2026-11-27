//! Engine adapters. Each engine is an official agent CLI that we launch as a
//! child process and whose JSON stream we normalize into `NormEvent`s.
//! The harness never talks to a model API itself and never touches OAuth
//! tokens: usage runs through the CLI, on whatever plan it is logged into.

pub mod claude;
pub mod codex;

use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NormEvent {
    UserPrompt { text: String },
    Init {
        engine_session_id: String,
        model: Option<String>,
        cwd: Option<String>,
        tools: Vec<String>,
        /// MCP servers, plugins, skills and agents the CLI loaded (Claude only).
        #[serde(skip_serializing_if = "Value::is_null")]
        extras: Value,
    },
    Text { text: String },
    Thinking { text: String },
    ToolUse { id: String, name: String, input: Value },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
        /// Images the tool returned. The engine fills `data` (base64); the runner saves
        /// them to files and swaps `data` for `path` before storing.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        media: Vec<Value>,
        /// Structured result from the CLI (diff hunks, file path, stdout/stderr…), trimmed.
        #[serde(default, skip_serializing_if = "Value::is_null")]
        meta: Value,
    },
    Usage { message_id: String, input: i64, output: i64, cache_read: i64, cache_write: i64 },
    Result {
        ok: bool,
        text: Option<String>,
        cost_usd: Option<f64>,
        duration_ms: Option<i64>,
        turns: Option<i64>,
        input: i64,
        output: i64,
        cache_read: i64,
        cache_write: i64,
        /// Tools the CLI refused because of the permission mode.
        denials: Vec<String>,
    },
    /// Plan usage windows from Claude Code's rate_limit_event.
    RateLimit { five_hour: Option<f64>, five_hour_resets: Option<i64>, seven_day: Option<f64>, seven_day_resets: Option<i64>, status: Option<String> },
    /// Claude Code's own one-line summary after each turn.
    Summary { text: String, category: Option<String>, needs_action: Option<String> },
    Stderr { text: String },
    Exit { code: Option<i32> },
    Raw { value: Value },
}

impl NormEvent {
    pub fn kind(&self) -> &'static str {
        match self {
            NormEvent::UserPrompt { .. } => "user_prompt",
            NormEvent::Init { .. } => "init",
            NormEvent::Text { .. } => "text",
            NormEvent::Thinking { .. } => "thinking",
            NormEvent::ToolUse { .. } => "tool_use",
            NormEvent::ToolResult { .. } => "tool_result",
            NormEvent::Usage { .. } => "usage",
            NormEvent::Result { .. } => "result",
            NormEvent::RateLimit { .. } => "rate_limit",
            NormEvent::Summary { .. } => "summary",
            NormEvent::Stderr { .. } => "stderr",
            NormEvent::Exit { .. } => "exit",
            NormEvent::Raw { .. } => "raw",
        }
    }
}

/// What the UI asks for when it starts or continues a run.
#[derive(Debug, Clone, Default)]
pub struct RunRequest {
    pub cwd: String,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    /// Engine-side session id to continue, if this is a follow-up.
    pub resume: Option<String>,
    pub append_system_prompt: Option<String>,
    /// Extra tools to pre-approve, e.g. `mcp__claude_ai_Second_Brain`.
    pub allowed_tools: Vec<String>,
    /// Reasoning effort (claude: low|medium|high|xhigh|max; codex: model_reasoning_effort).
    pub effort: Option<String>,
    /// Turn on the agent's task-list tools so the UI can show live to-dos.
    pub tasks: bool,
    /// Extra plugin folders (`--plugin-dir`) and an MCP config file (`--mcp-config`).
    pub plugin_dirs: Vec<String>,
    pub mcp_configs: Vec<String>,
    /// Run the whole session as this Claude Code agent (`--agent`).
    pub agent: Option<String>,
    /// MCP tool that answers permission prompts (`--permission-prompt-tool`).
    pub permission_tool: Option<String>,
}

/// Things the harness provides to every run.
#[derive(Debug, Clone)]
pub struct RunCtx {
    pub harness_session_id: String,
    pub collector_port: u16,
    pub hooks_settings_path: PathBuf,
}

pub trait Engine: Send + Sync {
    fn id(&self) -> &'static str;
    /// Build the child process. The prompt is written to stdin afterwards.
    fn command(&self, binary: &str, req: &RunRequest, ctx: &RunCtx) -> Command;
    /// Turn one stdout line into zero or more normalized events.
    fn parse_line(&self, line: &str) -> Vec<NormEvent>;
    fn supports_resume(&self) -> bool;
}

pub fn get(id: &str) -> Option<Box<dyn Engine>> {
    match id {
        "claude" => Some(Box::new(claude::Claude)),
        "codex" => Some(Box::new(codex::Codex)),
        _ => None,
    }
}

/// Build a Command for a resolved binary. On Windows, npm installs `.cmd`
/// shims which have to go through cmd.exe; we also hide the console window.
pub fn base_command(binary: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let lower = binary.to_lowercase();
        let mut c = if lower.ends_with(".cmd") || lower.ends_with(".bat") {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(binary);
            c
        } else {
            Command::new(binary)
        };
        c.creation_flags(CREATE_NO_WINDOW);
        c
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::process::CommandExt;
        let mut c = Command::new(binary);
        // Own process group, so Stop also kills tools the agent spawned.
        c.process_group(0);
        c
    }
}

pub fn str_of(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(|s| s.to_string())
}

pub fn int_of(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}
