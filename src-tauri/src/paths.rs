//! Finding the agent CLIs. Desktop apps launched from the Dock or Start menu
//! don't get your shell's PATH, so on macOS/Linux we borrow it from a login shell.

use crate::db::{self, Db};
use std::path::PathBuf;

pub fn adopt_login_shell_path() {
    #[cfg(unix)]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        if let Ok(out) = std::process::Command::new(shell)
            .args(["-ilc", "printf '%s' \"$PATH\""])
            .stdin(std::process::Stdio::null())
            .output()
        {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            // Interactive shells can print banners; keep only the last line.
            if let Some(last) = p.lines().last() {
                if last.contains('/') {
                    let cur = std::env::var("PATH").unwrap_or_default();
                    std::env::set_var("PATH", format!("{last}:{cur}"));
                }
            }
        }
    }
}

pub fn resolve_binary(db: &Db, engine: &str) -> Option<String> {
    let key = format!("{engine}_path");
    if let Some(p) = db::get_setting(&db.lock().unwrap(), &key).filter(|s| !s.trim().is_empty()) {
        return Some(p);
    }
    if let Ok(p) = which::which(engine) {
        return Some(p.to_string_lossy().to_string());
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    let candidates: Vec<PathBuf> = vec![
        PathBuf::from(&home).join(".claude/local").join(engine),
        PathBuf::from(&home).join(".local/bin").join(engine),
        PathBuf::from("/opt/homebrew/bin").join(engine),
        PathBuf::from("/usr/local/bin").join(engine),
        PathBuf::from(&home).join(".local/bin").join(format!("{engine}.exe")),
        PathBuf::from(&home).join("AppData/Roaming/npm").join(format!("{engine}.cmd")),
    ];
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().to_string())
}

pub fn version_of(db: &Db, engine: &str) -> Option<String> {
    let bin = resolve_binary(db, engine)?;
    let out = crate::engine::base_command(&bin).arg("--version").output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}
