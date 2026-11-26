//! Real terminals for the Terminal tabs: each tab is a login shell in a PTY.
//! Output streams to the UI as `harness://pty` events; xterm.js renders it.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

struct Term {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys {
    terms: Mutex<HashMap<String, Arc<Mutex<Term>>>>,
}

fn shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".into())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| {
            if cfg!(target_os = "macos") { "/bin/zsh".into() } else { "/bin/bash".into() }
        })
    }
}

impl Ptys {
    pub fn open(&self, app: AppHandle, cwd: &str, cols: u16, rows: u16) -> anyhow::Result<String> {
        let pair = native_pty_system().openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })?;
        let mut cmd = CommandBuilder::new(shell());
        #[cfg(not(windows))]
        cmd.arg("-l");
        if std::path::Path::new(cwd).is_dir() {
            cmd.cwd(cwd);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "VZN");
        let child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        let id = uuid::Uuid::new_v4().to_string();
        self.terms
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(Mutex::new(Term { master: pair.master, writer, child })));

        let tid = id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut carry: Vec<u8> = vec![];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        carry.extend_from_slice(&buf[..n]);
                        // Only send whole UTF-8 characters; keep a split one for next time.
                        let cut = match std::str::from_utf8(&carry) {
                            Ok(_) => carry.len(),
                            Err(e) if e.error_len().is_none() => e.valid_up_to(),
                            Err(_) => carry.len(),
                        };
                        let text = String::from_utf8_lossy(&carry[..cut]).into_owned();
                        carry.drain(..cut);
                        if !text.is_empty() {
                            let _ = app.emit("harness://pty", json!({ "id": tid, "data": text }));
                        }
                    }
                }
            }
            let _ = app.emit("harness://pty", json!({ "id": tid, "exit": true }));
        });
        Ok(id)
    }

    fn get(&self, id: &str) -> anyhow::Result<Arc<Mutex<Term>>> {
        self.terms.lock().unwrap().get(id).cloned().ok_or_else(|| anyhow::anyhow!("terminal closed"))
    }

    pub fn write(&self, id: &str, data: &str) -> anyhow::Result<()> {
        let t = self.get(id)?;
        let mut t = t.lock().unwrap();
        t.writer.write_all(data.as_bytes())?;
        t.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> anyhow::Result<()> {
        let t = self.get(id)?;
        t.lock().unwrap().master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })?;
        Ok(())
    }

    pub fn close(&self, id: &str) {
        if let Some(t) = self.terms.lock().unwrap().remove(id) {
            let _ = t.lock().unwrap().child.kill();
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<String> = self.terms.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.close(&id);
        }
    }
}
