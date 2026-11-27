//! Your agents: Claude Code subagent files (`~/.claude/agents/<name>.md`, or a
//! project's `.claude/agents/`). Markdown with YAML frontmatter (name, description,
//! tools, model, color) and the agent's instructions as the body. Because they are
//! the CLI's own format, the same agents work in Claude Code in the terminal too.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Agent {
    pub name: String,
    pub description: String,
    /// Empty = all tools (inherits).
    #[serde(default)]
    pub tools: Vec<String>,
    /// "", "inherit", "haiku", "sonnet", "opus" or a model id.
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub color: String,
    /// The instructions (system prompt).
    #[serde(default)]
    pub body: String,
    /// "user" or "project".
    #[serde(default)]
    pub scope: String,
    #[serde(default)]
    pub path: String,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_else(|_| ".".into()))
}
fn user_dir() -> PathBuf {
    home().join(".claude").join("agents")
}
fn project_dir(cwd: &str) -> PathBuf {
    Path::new(cwd).join(".claude").join("agents")
}

pub fn valid_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 64 && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !n.starts_with('-')
}

pub fn parse(text: &str, path: &Path, scope: &str) -> Option<Agent> {
    let rest = text.strip_prefix("---")?;
    let end = rest.find("\n---")?;
    let (front, body) = (&rest[..end], &rest[end + 4..]);
    let mut a = Agent { scope: scope.into(), path: path.to_string_lossy().into_owned(), ..Default::default() };
    let mut key = String::new();
    for line in front.lines() {
        if let Some((k, v)) = line.split_once(':').filter(|(k, _)| !k.starts_with(' ') && !k.trim().is_empty()) {
            key = k.trim().to_string();
            let v = v.trim().trim_matches('"').trim_matches('\'').to_string();
            match key.as_str() {
                "name" => a.name = v,
                "description" => a.description = if matches!(v.as_str(), ">" | "|" | ">-" | "|-") { String::new() } else { v },
                "model" => a.model = v,
                "color" => a.color = v,
                "tools" => a.tools = v.trim_matches(['[', ']']).split(',').map(|t| t.trim().trim_matches('"').to_string()).filter(|t| !t.is_empty()).collect(),
                _ => {}
            }
        } else if key == "description" && line.starts_with(' ') {
            a.description = format!("{} {}", a.description, line.trim()).trim().to_string();
        } else if key == "tools" && line.trim_start().starts_with("- ") {
            a.tools.push(line.trim_start()[2..].trim().to_string());
        }
    }
    if a.name.is_empty() {
        a.name = path.file_stem()?.to_string_lossy().into_owned();
    }
    a.body = body.trim_start_matches(['\r', '\n']).trim_end().to_string();
    Some(a)
}

pub fn render(a: &Agent) -> String {
    let one = |s: &str| s.replace('\n', " ").trim().to_string();
    let mut f = format!("---\nname: {}\ndescription: {}\n", a.name, one(&a.description));
    if !a.tools.is_empty() {
        f.push_str(&format!("tools: {}\n", a.tools.join(", ")));
    }
    if !a.model.is_empty() {
        f.push_str(&format!("model: {}\n", a.model));
    }
    if !a.color.is_empty() {
        f.push_str(&format!("color: {}\n", a.color));
    }
    format!("{f}---\n\n{}\n", a.body.trim())
}

fn scan(dir: &Path, scope: &str) -> Vec<Agent> {
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    rd.filter_map(Result::ok)
        .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("md"))
        .filter_map(|e| parse(&std::fs::read_to_string(e.path()).ok()?, &e.path(), scope))
        .collect()
}

/// Project agents first (they win on a name clash), then yours.
pub fn list(cwd: Option<&str>) -> Vec<Agent> {
    let mut out = cwd.map(|c| scan(&project_dir(c), "project")).unwrap_or_default();
    for a in scan(&user_dir(), "user") {
        if !out.iter().any(|x| x.name == a.name) {
            out.push(a);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn file_of(name: &str, cwd: &str) -> Option<String> {
    list(Some(cwd)).into_iter().find(|a| a.name == name).map(|a| a.path)
}

pub fn save(mut a: Agent, cwd: Option<&str>, previous: Option<&str>) -> anyhow::Result<Agent> {
    a.name = a.name.trim().to_lowercase().replace([' ', '_'], "-");
    if !valid_name(&a.name) {
        anyhow::bail!("Use lowercase letters, numbers and dashes for the name");
    }
    if a.description.trim().is_empty() {
        anyhow::bail!("Say when to use this agent in the description");
    }
    let dir = match (a.scope.as_str(), cwd) {
        ("project", Some(c)) => project_dir(c),
        _ => user_dir(),
    };
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{}.md", a.name));
    if let Some(prev) = previous.filter(|p| Path::new(p) != path) {
        if is_agent_file(prev) {
            let _ = std::fs::remove_file(prev);
        }
    }
    std::fs::write(&path, render(&a))?;
    a.path = path.to_string_lossy().into_owned();
    Ok(a)
}

fn is_agent_file(p: &str) -> bool {
    let p = Path::new(p);
    p.extension().and_then(|x| x.to_str()) == Some("md") && p.parent().map(|d| d.ends_with(".claude/agents")).unwrap_or(false)
}

pub fn delete(path: &str) -> anyhow::Result<()> {
    if !is_agent_file(path) {
        anyhow::bail!("not an agent file");
    }
    std::fs::remove_file(path)?;
    Ok(())
}

/// Prompt for drafting an agent from a plain description, following how good
/// subagents are written: one job, a description that says when to use it, the
/// fewest tools that do the job, and instructions with steps, standards and output.
pub fn draft_prompt(desc: &str) -> String {
    format!(
        r#"Design a Claude Code subagent from this description:

"{desc}"

Return ONLY a JSON object, no prose, with these keys:
- "name": kebab-case, 2-4 words
- "description": one or two sentences that say WHAT it does and WHEN to use it (start with the job; add "Use proactively when ..." if it should be picked automatically). This text is how Claude decides to call it.
- "tools": the smallest list of Claude Code tools it needs, from: Read, Grep, Glob, Edit, Write, Bash, WebFetch, WebSearch, Agent. Use [] only if it truly needs everything.
- "model": "haiku" for fast, mechanical jobs; "sonnet" for normal work; "opus" for hard reasoning, design or review; "inherit" when unsure.
- "color": one of red, orange, yellow, green, blue, purple, pink, cyan
- "body": the agent's system prompt in markdown, in second person ("You are ..."). Include: its role in one line; when invoked, numbered steps to follow; the standards or checklist it holds work to; what it must not do; and the exact shape of what it reports back (it reports to another agent, so lead with the result and keep it short). 150-400 words. No placeholder text."#
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        let a = Agent { name: "code-reviewer".into(), description: "Reviews diffs. Use proactively after edits.".into(), tools: vec!["Read".into(), "Grep".into()], model: "opus".into(), color: "blue".into(), body: "You are a reviewer.\n\n1. Read the diff.".into(), ..Default::default() };
        let text = render(&a);
        let b = parse(&text, Path::new("/x/.claude/agents/code-reviewer.md"), "user").unwrap();
        assert_eq!(b.name, "code-reviewer");
        assert_eq!(b.tools, vec!["Read", "Grep"]);
        assert_eq!(b.model, "opus");
        assert_eq!(b.body, a.body);
        assert!(valid_name("pixel-artist-2"));
        assert!(!valid_name("Bad Name"));
        let multi = "---\nname: x\ndescription: >\n  long text\n  here\ntools:\n  - Read\n  - Bash\n---\nBody";
        let c = parse(multi, Path::new("/a/x.md"), "user").unwrap();
        assert_eq!(c.tools, vec!["Read", "Bash"]);
        assert!(c.description.contains("long text here"));
    }
}
