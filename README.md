# VZN

VZN (repo: harness) is a personal desktop app for running coding agents: launch Claude Code (and later Codex) sessions, watch them live, and keep every message, tool call, hook and telemetry point in one local SQLite file. Its look is a neutral near-black product UI: cards with hairline borders, stat tiles, tinted status pills, an agent timeline, a context-window grid and an activity heatmap.

![session](docs/session.png)

![overview](docs/overview.png)

## What v1 does

- **Launch sessions.** You pick a folder, engine, permission mode and model, then type a prompt. VZN runs the official `claude -p --output-format stream-json --verbose` and streams it live.
- **Overview.** Stat tiles (spend, tokens, runs, files, plan 5h/7d), an activity heatmap, top runs by cost and the build observatory.
- **Timeline.** Every run gets lanes for model thinking, reads, edits, shell and other tools, with hover details and a 0.5x/1x/2x replay.
- **Context window.** A 200-square grid of the last turn's context (cached, new, output, free).
- **Live session view.** You see messages rendered as markdown, and tool calls as rows you can expand to see input and result. Claude's own one-line turn summary appears under the title. Follow-ups resume the same session with `--resume`. Stop kills the whole process group.
- **Hooks into SQLite.** Every run gets a `--settings` file that registers all hook events (SessionStart, PreToolUse, PostToolUse, Stop, …). Each hook `curl`s its payload to a local collector on `127.0.0.1:47821`.
- **Telemetry into SQLite.** Claude Code's own OpenTelemetry exporter is pointed at the same collector. It records tokens, cost, lines changed, edit decisions, API requests and tool results.
- **Plan usage bars.** Your 5-hour and 7-day plan usage and reset times come from Claude Code's own `rate_limit_event` and appear in the top strip.
- **Build observatory.** Every file an agent touches becomes a glowing 5×5 dot glyph, grouped by folder. More touches light more dots. Lime means edited, orange means written or new, periwinkle means read only. A glyph glows for a few seconds after it's touched, so you can watch the repo grow.
- **Second Brain.**
  - *Use my taste* (on by default): appends a system prompt telling Claude to call your `get_taste_profile` and `get_briefing` before design work, and pre-approves the Second Brain tools.
  - *Search*: point Settings → Brain folder at your local second-brain repo, hit Reindex, and get instant full-text search (SQLite FTS5) with note previews.
  - *Capture* and *Brief me*: run as normal Claude sessions through your Second Brain connector, so they follow its rules (search first, one note per item) and show up under Runs.
  - *Log this session to my brain*: resumes any finished session and asks Claude to file it with `log_project`. That Claude has the full context of the work.

## New in v0.5

- **Run page is the chat.** No timeline, no big title. Your messages, a quiet collapsible
  "what it did" line per step (Read 2 files, edited 1, ran 3 commands…), and the answer in full contrast.
- **Results show up properly.** Images, video and audio from any tool or connector (Higgsfield
  and friends) render inline with the parameters that made them (model, aspect ratio, prompt…),
  a lightbox, Save to Downloads/VZN, Copy link, Show in Finder. Edits show as diffs, shell output
  as a terminal, web pages get a Preview.
- **Per-run sidebar** (⌘\): details, to-dos, context, what was loaded, plus that run's own
  Files, Browser (links you click open here) and Terminal (⌘J) in its folder.
- **Every path and link is clickable**, with a right-click menu: open here, open with default
  app, Show in Finder, Copy path or link.
- **Second Brain is pre-connected.** VZN keeps its own copy of the second-brain repo from GitHub
  (pulled on launch and every 15 minutes). Add notes from the Brain page; they go through the
  Second Brain connector, which files and commits them, and appear on the map once pulled.

![Run](docs/run.png)

## New in v0.4

- **Simpler composer.** One picker for engine, model and effort; folder and permission chips; a + menu for to-dos, taste and project; dictation (the webview's speech engine, or macOS's own on-device dictation).
- **Workspace.** Terminal tabs (real login shells in a PTY, xterm.js), a file viewer with syntax colours and touched-file dots, and a browser preview that picks up the localhost URLs your runs print.
- **Projects.** A folder, standing instructions and pinned Second Brain notes that every run in the project gets, plus its runs and the files they made.
- **Plugins & MCP.** Turn installed Claude Code plugins on and off, add plugin folders (`--plugin-dir`) and extra MCP servers (`--mcp-config`), and health-check servers. Each run shows what it loaded.
- **Brain living map.** Notes as constellations by kind; notes agents looked up glow, and light up live during a run. Each run gets a brain receipt.
- **Mistake ledger.** Failed tool calls, permission denials and failed turns grouped into repeat patterns. Save them to your brain, or hand them to Claude to turn into checks.
- **Spend and streak.** 30-day burn chart, model mix ring and your coding streak. Context breakdown per run.
- **Themes and motion.** Midnight, OLED, Graphite, PXL and Paper, any accent, per-token tweaks. Animations use Motion (MIT) and respect reduced motion.

## Why Rust (Tauri) and not Electron

- **Small and light.** The app is ~10 MB instead of ~150 MB, because it uses the system webview instead of shipping Chromium. It idles at a fraction of Electron's memory, which matters for an app you leave open all day.
- **Rust is good at the real job here.** That job is supervising child processes, reading their streams on threads, running a local HTTP collector and writing SQLite, all without a garbage collector or a Node runtime.
- **The UI is still React and TypeScript**, so it is easy to restyle and easy for agents to work on.

## Staying within the terms

VZN never calls a model API and never reads, stores or proxies an OAuth token. It only launches the unmodified `claude` (or `codex`) binary, which is already signed in on your machine, and reads the JSON it prints. Usage counts against whatever that CLI is logged into.

> Heads-up: since mid-2026, Anthropic meters `claude -p` (headless) usage against a separate programmatic/Agent SDK allowance on subscription plans, not the same pool as interactive use. Check your plan's usage page if the numbers look different from what you expect.

## Run it

Prerequisites:
- Node 20+
- Rust (`rustup`)
- Claude Code installed and logged in (`claude` works in your terminal)
- Tauri's OS prerequisites, see <https://tauri.app/start/prerequisites/>. On macOS that's Xcode Command Line Tools. On Windows it's the MSVC build tools and WebView2, which is already installed on Windows 11.

```bash
npm install
npm run app        # dev mode with hot reload
npm run bundle     # builds a real installer (.dmg / .msi / .AppImage) in src-tauri/target/release/bundle
```

First launch:
1. Open **Settings**.
2. Set your default project folder.
3. Optionally set your local second-brain repo folder and hit **Reindex** in Brain.
4. If your Second Brain connector has a different name in Claude Code (run `/mcp` in Claude Code to see it), set **Brain MCP server name**. The tool prefix is `mcp__<name>`.

Shortcuts:
- ⌘N / Ctrl+N: new session
- ⌘↵: launch or send
- ⌘1–4: switch views

## Track your terminal sessions too

Add this to your shell profile and every interactive `claude` you run sends telemetry to VZN while it's open:

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:47821
```

## Layout

```
src-tauri/src/
  lib.rs           Tauri commands + app setup
  runner.rs        spawns engines, reads the stream, stores + emits events
  engine/mod.rs    Engine trait + normalized event type (NormEvent)
  engine/claude.rs Claude Code adapter (stream-json, hooks, OTel env)
  engine/codex.rs  Codex adapter (codex exec --json), experimental
  collector.rs     local HTTP collector: /hook, /v1/metrics, /v1/logs
  brain.rs         Second Brain index (FTS5) + agent prompts
  db.rs            SQLite schema + queries
  paths.rs         finds the CLIs (borrows your login-shell PATH on macOS)
src/
  App.tsx                     shell, sidebar, stats strip
  components/SessionView.tsx  live transcript + rail
  components/Observatory.tsx  dot-matrix file visualization
  components/Brain.tsx        search / capture / brief
  components/NewSession.tsx, Settings.tsx
```

Adding an engine means one file that implements `Engine` (`command` + `parse_line`). The UI only renders `NormEvent`s, so it doesn't change.

Data lives in your app-data folder (`harness.db`):
- macOS: `~/Library/Application Support/in.pxlvzn.vzn/`
- Windows: `%APPDATA%\in.pxlvzn.vzn\`
- Linux: `~/.local/share/in.pxlvzn.vzn/`

## Tests

```bash
cd src-tauri && cargo test
```

These cover stream parsing and brain indexing. A debug build also has an end-to-end smoke hook: set `HARNESS_E2E_PROMPT` and `HARNESS_E2E_CWD` and it launches a session on startup.

## Next ideas

- Real terminals in tabs (xterm.js + a PTY)
- Approve or deny tool calls from the UI (`--permission-prompt-tool`)
- Worktree per session for parallel runs
- Claude vs Codex arena
- Session replay scrubber
- Mistake ledger that feeds your `mistakes-to-checks` skill
