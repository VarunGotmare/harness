# CLI reference (`vzn`)

The `vzn` command runs and manages VZN servers, background services, remote access, threads, workflows, and diagnostics. Run `vzn --help` or `vzn <command> --help` for full flags.

See [Install VZN](./install.md#command-line) for installation (the [VZN releases](https://github.com/YuvrajxGarg/vzn/releases), or `npx t3@latest`).

## Running and connecting

| Command                    | Description                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `vzn [path]` / `vzn start` | Start a foreground server and open the web app (optionally in a project directory).                                               |
| `vzn serve`                | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                      |
| `vzn app [path]`           | Open a directory as a project/thread in the running desktop app.                                                                  |
| `vzn up`                   | Interactive setup for remote access (VZN Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `vzn connect`              | Manage VZN Connect (`vzn connect`, `status`, `login`, `logout`, `link`, `unlink`).                                                |
| `vzn status`               | Show how other devices can reach this host (`--json`).                                                                            |
| `vzn pair`                 | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                     |

## Background service and updates

| Command                         | Description                                                                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vzn service`                   | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `vzn update [version]`          | Update `vzn` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                   |
| `vzn install` / `vzn uninstall` | Install or remove the `vzn` launcher and background service (keeps `~/.t3/userdata`).                                                               |

## Threads, projects, and workflows

| Command        | Description                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vzn thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `vzn project`  | Manage projects on the host (e.g. `vzn project add <path> --track <folder>`).                                                                                                                                 |
| `vzn workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                        |

## Environments, auth, themes, and policy

| Command           | Description                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vzn environment` | Link or manage peer environments (`vzn environment link <addr> --pairing-code <code> --access <mode>`, `--from <file>`).                                |
| `vzn auth`        | Manage pairing codes, sessions, and VZN Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`). |
| `vzn theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                     |
| `vzn policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).               |

## Diagnostics and maintenance

| Command             | Description                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `vzn doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`).                                       |
| `vzn browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `vzn trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `vzn triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the VZN triage playbook.                   |
| `vzn feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
