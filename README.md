<p align="center">
  <img src="./assets/prod/black-macos-1024.png" width="96" height="96" alt="VZN" />
</p>

<h1 align="center">VZN</h1>

<p align="center">Yuvraj's desktop harness for Claude Code.</p>

> **Unofficial fork.** VZN is built on the [T3 Code](https://github.com/pingdotgg/t3code) source code
> (MIT licensed, © 2026 T3 Tools Inc.). It is not affiliated with, endorsed by, or maintained by
> T3 Tools, Inc. T3 Code's names, logos and icons are not used here; see [TRADEMARK.md](./TRADEMARK.md).

VZN runs your own signed-in `claude` CLI on your machine and gives it a fast desktop, web and phone
interface: threads per project, worktrees, diffs, commit/push/PR, terminal, browser preview,
usage, scheduled tasks, MCP tools and remote access.

- **Claude Code first.** Claude is the only agent turned on by default. Other agents (Codex, Cursor,
  OpenCode, Grok, Pi, ACP agents) are still in the code and can be switched on in Settings → Providers.
- **No token reuse.** VZN starts the official `claude` binary. It never reads or reuses Claude
  Code's OAuth token.
- **Private by default.** Usage analytics are off unless `T3CODE_TELEMETRY_ENABLED=true`.
- **Own data folder.** State lives in `~/.vzn`, so VZN never touches a T3 Code install.

The previous Tauri version of VZN is kept on the `vzn-tauri-legacy` branch.

## Build

```sh
# Node 26 and pnpm 12 (see package.json "engines")
pnpm install
pnpm run dev                 # server + web, prints a pairing URL
pnpm run dist:desktop:dmg    # macOS app (unsigned) into release/
pnpm run dist:desktop:win    # Windows installer into release/
```

You need [Claude Code](https://claude.com/product/claude-code) installed and signed in (`claude auth login`).

## License

MIT, see [LICENSE](./LICENSE). The original copyright notice of T3 Tools Inc. is kept as the license requires.
