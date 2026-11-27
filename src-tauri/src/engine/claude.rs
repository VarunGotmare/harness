//! Claude Code adapter: `claude -p --output-format stream-json --verbose`.
//! Hooks come in through a `--settings` file that posts every hook payload to
//! the local collector; telemetry comes in through Claude Code's own
//! OpenTelemetry exporter pointed at the same collector.

use super::{base_command, int_of, str_of, Engine, NormEvent, RunCtx, RunRequest};
use serde_json::Value;
use std::process::Command;

pub struct Claude;

const TOOLS_WITH_TASKS: &str = "Task,Agent,Bash,BashOutput,KillShell,Edit,MultiEdit,Read,Write,NotebookEdit,Glob,Grep,LS,WebFetch,WebSearch,Skill,ToolSearch,TaskStop,Monitor,EnterWorktree,ExitWorktree,TaskCreate,TaskUpdate,TaskList,TaskGet,TodoWrite";

impl Engine for Claude {
    fn id(&self) -> &'static str {
        "claude"
    }

    fn supports_resume(&self) -> bool {
        true
    }

    fn command(&self, binary: &str, req: &RunRequest, ctx: &RunCtx) -> Command {
        let mut c = base_command(binary);
        c.arg("-p")
            .arg("--output-format")
            .arg("stream-json")
            .arg("--verbose")
            .arg("--settings")
            .arg(&ctx.hooks_settings_path);
        if let Some(m) = req.model.as_deref().filter(|s| !s.is_empty()) {
            c.arg("--model").arg(m);
        }
        if let Some(p) = req.permission_mode.as_deref().filter(|s| !s.is_empty()) {
            c.arg("--permission-mode").arg(p);
        }
        if let Some(r) = req.resume.as_deref() {
            c.arg("--resume").arg(r);
        }
        if let Some(e) = req.effort.as_deref().filter(|s| !s.is_empty()) {
            c.arg("--effort").arg(e);
        }
        let mut sys = req.append_system_prompt.clone().unwrap_or_default();
        if req.tasks {
            // `--tools default,X` would replace the default set with X only, so name the
            // usual built-ins explicitly (unknown names are ignored by the CLI).
            c.arg("--tools").arg(TOOLS_WITH_TASKS);
            sys.push_str("\n\nFor any task with more than two steps, first lay out the steps with TaskCreate, then keep them current with TaskUpdate (in_progress when you start a step, completed when it's done). The user watches this list live.");
        }
        if !sys.trim().is_empty() {
            c.arg("--append-system-prompt").arg(sys.trim());
        }
        for d in &req.plugin_dirs {
            c.arg("--plugin-dir").arg(d);
        }
        for m in &req.mcp_configs {
            c.arg("--mcp-config").arg(m);
        }
        if let Some(a) = req.agent.as_deref().filter(|s| !s.is_empty()) {
            c.arg("--agent").arg(a);
        }
        if let Some(t) = req.permission_tool.as_deref() {
            c.arg("--permission-prompt-tool").arg(t);
        }
        if !req.allowed_tools.is_empty() {
            c.arg("--allowedTools").arg(req.allowed_tools.join(","));
        }
        let endpoint = format!("http://127.0.0.1:{}", ctx.collector_port);
        c.current_dir(&req.cwd)
            .env("HARNESS_SESSION", &ctx.harness_session_id)
            .env("HARNESS_PORT", ctx.collector_port.to_string())
            .env("CLAUDE_CODE_ENABLE_TELEMETRY", "1")
            .env("OTEL_METRICS_EXPORTER", "otlp")
            .env("OTEL_LOGS_EXPORTER", "otlp")
            .env("OTEL_EXPORTER_OTLP_PROTOCOL", "http/json")
            .env("OTEL_EXPORTER_OTLP_ENDPOINT", &endpoint)
            .env("OTEL_METRIC_EXPORT_INTERVAL", "5000")
            .env("OTEL_LOGS_EXPORT_INTERVAL", "2000")
            .env(
                "OTEL_RESOURCE_ATTRIBUTES",
                format!("harness.session={}", ctx.harness_session_id),
            );
        c
    }

    fn parse_line(&self, line: &str) -> Vec<NormEvent> {
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => return vec![NormEvent::Stderr { text: line.to_string() }],
        };
        let mut out = vec![];
        match v.get("type").and_then(|t| t.as_str()).unwrap_or("") {
            "system" if v.get("subtype").and_then(|s| s.as_str()) == Some("init") => {
                out.push(NormEvent::Init {
                    engine_session_id: str_of(&v, "session_id").unwrap_or_default(),
                    model: str_of(&v, "model"),
                    cwd: str_of(&v, "cwd"),
                    tools: v
                        .get("tools")
                        .and_then(|t| t.as_array())
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                        .unwrap_or_default(),
                    extras: serde_json::json!({
                        "mcp_servers": v.get("mcp_servers"),
                        "plugins": v.get("plugins"),
                        "skills": v.get("skills"),
                        "agents": v.get("agents"),
                        "version": v.get("claude_code_version"),
                        "slash_commands": v.get("slash_commands"),
                        "terminal_slash_commands": v.get("terminal_slash_commands"),
                    }),
                });
            }
            "assistant" => {
                let msg = v.get("message").cloned().unwrap_or(Value::Null);
                if let Some(content) = msg.get("content").and_then(|c| c.as_array()) {
                    for block in content {
                        match block.get("type").and_then(|t| t.as_str()).unwrap_or("") {
                            "text" => out.push(NormEvent::Text {
                                text: str_of(block, "text").unwrap_or_default(),
                            }),
                            "thinking" => out.push(NormEvent::Thinking {
                                text: str_of(block, "thinking").unwrap_or_default(),
                            }),
                            "tool_use" => out.push(NormEvent::ToolUse {
                                id: str_of(block, "id").unwrap_or_default(),
                                name: str_of(block, "name").unwrap_or_default(),
                                input: block.get("input").cloned().unwrap_or(Value::Null),
                            }),
                            _ => {}
                        }
                    }
                }
                if let Some(u) = msg.get("usage") {
                    out.push(NormEvent::Usage {
                        message_id: str_of(&msg, "id").unwrap_or_default(),
                        input: int_of(u, "input_tokens"),
                        output: int_of(u, "output_tokens"),
                        cache_read: int_of(u, "cache_read_input_tokens"),
                        cache_write: int_of(u, "cache_creation_input_tokens"),
                    });
                }
            }
            "user" => {
                if let Some(content) = v.pointer("/message/content").and_then(|c| c.as_array()) {
                    let tool_blocks = content.iter().filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_result")).count();
                    for block in content {
                        if block.get("type").and_then(|t| t.as_str()) == Some("tool_result") {
                            let meta = if tool_blocks == 1 {
                                trim_meta(v.get("tool_use_result").or_else(|| v.get("toolUseResult")))
                            } else {
                                Value::Null
                            };
                            out.push(NormEvent::ToolResult {
                                tool_use_id: str_of(block, "tool_use_id").unwrap_or_default(),
                                content: flatten_content(block.get("content")),
                                is_error: block.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false),
                                media: media_of(block.get("content")),
                                meta,
                            });
                        }
                    }
                }
            }
            "result" => {
                let u = v.get("usage").cloned().unwrap_or(Value::Null);
                out.push(NormEvent::Result {
                    ok: !v.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false),
                    text: str_of(&v, "result"),
                    cost_usd: v.get("total_cost_usd").and_then(|x| x.as_f64()),
                    duration_ms: v.get("duration_ms").and_then(|x| x.as_i64()),
                    turns: v.get("num_turns").and_then(|x| x.as_i64()),
                    input: int_of(&u, "input_tokens"),
                    output: int_of(&u, "output_tokens"),
                    cache_read: int_of(&u, "cache_read_input_tokens"),
                    cache_write: int_of(&u, "cache_creation_input_tokens"),
                    denials: v
                        .get("permission_denials")
                        .and_then(|d| d.as_array())
                        .map(|a| a.iter().filter_map(|x| x.get("tool_name").and_then(|n| n.as_str()).map(String::from)).collect())
                        .unwrap_or_default(),
                });
            }
            "rate_limit_event" => {
                let w = v.pointer("/rate_limit_info/unifiedWindows").cloned().unwrap_or(Value::Null);
                let util = |k: &str| w.pointer(&format!("/{k}/utilization")).and_then(|x| x.as_f64());
                let resets = |k: &str| w.pointer(&format!("/{k}/resetsAt")).and_then(|x| x.as_i64());
                out.push(NormEvent::RateLimit {
                    five_hour: util("five_hour"),
                    five_hour_resets: resets("five_hour"),
                    seven_day: util("seven_day"),
                    seven_day_resets: resets("seven_day"),
                    status: v.pointer("/rate_limit_info/status").and_then(|x| x.as_str()).map(String::from),
                });
            }
            "system" if v.get("subtype").and_then(|s| s.as_str()) == Some("post_turn_summary") => {
                out.push(NormEvent::Summary {
                    text: str_of(&v, "status_detail").unwrap_or_default(),
                    category: str_of(&v, "status_category"),
                    needs_action: str_of(&v, "needs_action").filter(|s| !s.is_empty()),
                });
            }
            // High-volume plumbing we don't need to keep.
            "stream_event" | "active_goal" | "autocompact_state" => {}
            "system"
                if matches!(
                    v.get("subtype").and_then(|s| s.as_str()),
                    Some("hook_started" | "hook_response" | "status" | "task_summary" | "thinking_tokens" | "ui_invalidate" | "ui_status")
                ) => {}
            _ => out.push(NormEvent::Raw { value: v }),
        }
        out
    }
}

fn flatten_content(c: Option<&Value>) -> String {
    match c {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|i| match i.get("type").and_then(|t| t.as_str()) {
                Some("text") => i.get("text").and_then(|t| t.as_str()).map(String::from),
                Some("tool_reference") => i.get("tool_name").and_then(|t| t.as_str()).map(|t| format!("Loaded tool {t}")),
                Some("image") => Some("[image]".into()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

/// Base64 images inside a tool result (Read of an image, MCP image content, screenshots).
fn media_of(c: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(items)) = c else { return vec![] };
    items
        .iter()
        .filter(|i| i.get("type").and_then(|t| t.as_str()) == Some("image"))
        .filter_map(|i| {
            let src = i.get("source")?;
            let data = src.get("data")?.as_str()?;
            let mime = src.get("media_type").and_then(|m| m.as_str()).unwrap_or(if data.starts_with("/9j/") { "image/jpeg" } else { "image/png" });
            Some(serde_json::json!({ "kind": "image", "mime": mime, "data": data }))
        })
        .collect()
}

/// Keep the useful parts of the CLI's structured tool result, drop the bulky ones.
fn trim_meta(v: Option<&Value>) -> Value {
    let Some(Value::Object(m)) = v else { return Value::Null };
    let mut m = m.clone();
    m.remove("originalFile");
    if let Some(Value::Object(f)) = m.get_mut("file") {
        f.remove("base64");
        if let Some(Value::String(c)) = f.get("content") {
            if c.len() > 4000 {
                f.remove("content");
            }
        }
    }
    for k in ["content", "stdout", "stderr"] {
        if let Some(Value::String(c)) = m.get(k) {
            if c.len() > 20000 {
                let cut: String = c.chars().take(20000).collect();
                m.insert(k.into(), Value::String(cut));
            }
        }
    }
    if let Some(Value::Array(c)) = m.get("content") {
        if serde_json::to_string(c).map(|s| s.len()).unwrap_or(0) > 20000 {
            m.remove("content");
        }
    }
    Value::Object(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_core_events() {
        let c = Claude;
        let init = c.parse_line(r#"{"type":"system","subtype":"init","session_id":"abc","model":"m","cwd":"/x","tools":["Read"]}"#);
        assert!(matches!(&init[0], NormEvent::Init { engine_session_id, .. } if engine_session_id == "abc"));
        let a = c.parse_line(r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"hi"},{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/x/a.rs"}}],"usage":{"input_tokens":3,"output_tokens":5}}}"#);
        assert_eq!(a.len(), 3);
        let r = c.parse_line(r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"ok"}]}]}}"#);
        assert!(matches!(&r[0], NormEvent::ToolResult { content, .. } if content == "ok"));
        let rl = c.parse_line(r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"five_hour":{"resetsAt":1,"utilization":0.09},"seven_day":{"resetsAt":2,"utilization":0.18}}}}"#);
        assert!(matches!(&rl[0], NormEvent::RateLimit { seven_day: Some(x), .. } if (*x - 0.18).abs() < 1e-9));
        assert!(c.parse_line(r#"{"type":"stream_event"}"#).is_empty());
        let res = c.parse_line(r#"{"type":"result","is_error":false,"total_cost_usd":0.1,"num_turns":2,"usage":{"input_tokens":1,"output_tokens":2}}"#);
        assert!(matches!(&res[0], NormEvent::Result { ok: true, turns: Some(2), .. }));
    }
}
