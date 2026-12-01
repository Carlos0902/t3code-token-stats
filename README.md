# T3 Code Token Stats

Zero-dependency **token generation speed (`tok/s`) and prompt cache hit rate plugin** for [T3 Code](https://github.com/pingdotgg/t3code) — **strictly read-only**, leaving official T3 Code Nightly installs 100% untouched with zero update conflicts.

One shared analytics engine powering 4 interfaces across **macOS and Windows**:
- **Native Floating Capsule HUD + Tray / Menu Bar (macOS & Windows 10/11)** — draggable translucent pill anywhere on screen (including right next to T3 Code's composer model selector) with live `tok/s`, cache hit rate, and one-click detail popup
- **Global MCP Server** — query live & historical speed/cache metrics inside any T3 Code, Claude Code, Codex, OpenCode, or Antigravity conversation
- **Live Web Dashboard** — embeddable inside T3 Code's built-in Preview Panel via `t3.json`, with live SSE updates
- **CLI** — instant terminal summary & JSON export

---

## 🤖 One-Click Install (Paste into T3 Code or Any AI Agent)

> Copy and paste the prompt below directly into **T3 Code** (or Claude Code / Codex / OpenCode / Antigravity). The agent will clone the repo, register the global MCP server, launch the native Floating Capsule HUD (macOS or Windows), and verify everything end-to-end:

```text
Please install and enable the open-source plugin t3code-token-stats (https://github.com/Carlos0902/t3code-token-stats.git) for me:
1. Verify Node.js >= 22.5 (for built-in node:sqlite) and locate a permanent node binary path (e.g. /opt/homebrew/bin/node, /usr/local/bin/node, ~/.local/share/fnm/aliases/default/bin/node on macOS/Linux, or C:\Program Files\nodejs\node.exe on Windows — avoid ephemeral fnm_multishells paths).
2. Clone the repository into ~/.t3code-token-stats (or %USERPROFILE%\.t3code-token-stats on Windows; run git pull if it already exists).
3. Register the global MCP server named "t3code-token-stats" with command=<permanent node path>, args=["<install_dir>/src/mcp.mjs"], enabled=true (use t3_mcp_server_update if running inside T3 Code).
4. Set up and launch the native Floating Capsule HUD for my OS:
   - On macOS (if swiftc is available): run `bash macos/build.sh --install` inside the install directory, then launch `open "/Applications/T3 Token HUD.app"`.
   - On Windows 10/11: run `node src/hud-launcher.mjs` (or `wscript windows\launch-hud.vbs`) to start the WPF floating capsule & system tray HUD, and optionally run `powershell -NoProfile -ExecutionPolicy Bypass -File windows\install-startup.ps1` to add a Start Menu shortcut.
5. Run `node --test test/*.test.mjs` and `node src/cli.mjs --range all --limit 5` to verify, then summarize the measured stats along with how to use the HUD, MCP tools, and Web Dashboard (http://127.0.0.1:4318).
```

---

## Key Metrics & Read-Only Safety

The plugin reads `~/.t3/userdata/statev2.sqlite` (`%USERPROFILE%\.t3\userdata\statev2.sqlite` on Windows; overridable via `T3_DATA_DIR` or `T3CODE_HOME`) via short-lived **strictly read-only** handles (`node:sqlite` / `SQLITE_OPEN_READONLY`, opened and closed per query so T3 Code's SQLite WAL checkpoints are never blocked) and parses the latest `usage-scan-cache-v*.json`:

- **Active Model Speed (`tok/s`)**: Excludes non-model wait intervals (`command_execution`, `dynamic_tool`, `web_search`, `file_search`, `file_change`, `user_input_request`) using union-interval merging, then computes `outputTokens / activeSeconds`.
- **End-to-End Speed (`E2E tok/s`)**: Computes wall-clock throughput `outputTokens / totalSeconds`.
- **Prompt Cache Hit Rate**: `cachedInputTokens / max(inputTokens, cachedInputTokens + cacheCreationTokens)` with token-weighted aggregation, plus median and P90 active speeds per model.
- **Historical Scan Cache**: Reads `~/.t3/userdata/usage-scan-cache-v*.json` for long-term cross-session request volume and cache hit rates (note: scan cache does not store request start timestamps, so `tok/s` is omitted there).

---

## Manual Setup & Usage

```bash
git clone https://github.com/Carlos0902/t3code-token-stats.git ~/.t3code-token-stats
cd ~/.t3code-token-stats
```

### 1. Native Floating Capsule HUD (macOS & Windows)

Runs independently alongside official T3 Code without patching binaries or breaking updates. Drag the translucent capsule near T3 Code's composer footer (left of the model picker); clicking or dragging never steals keyboard focus.

#### macOS (SwiftUI + AppKit)

```bash
# Build dist/T3 Token HUD.app (pass --install to copy into /Applications)
npm run hud:build
# or: bash macos/build.sh --install

# Launch HUD
npm run hud
```

#### Windows 10/11 (Built-in PowerShell + WPF + System Tray)

Requires **no Visual Studio or extra .NET SDK** — uses built-in Windows PowerShell + WPF + the shared `node:sqlite` bridge (`src/hud-bridge.mjs`):

```powershell
# Launch silently in background (Floating Capsule + System Tray icon)
npm run hud
# Or double-click / run:
wscript windows\launch-hud.vbs

# Optional: add Start Menu shortcut (add -AutoStart to also launch at login)
powershell -NoProfile -ExecutionPolicy Bypass -File windows\install-startup.ps1 -AutoStart
```

**HUD Controls (both macOS & Windows)**:
- **Left-click capsule or menu bar / tray icon**: Opens the detail popup (live/latest turn card, `24h / 7d / 30d / All` toggle, KPI summary, Top 4 models breakdown, one-click Web Dashboard launcher).
- **Right-click**: Toggle **Only Show When T3 Code Is Active**, switch capsule display mode (`Latest Turn`, `Active Thread`, `Last 24h`, `All Time`), or reset capsule position.

### 2. Live Web Dashboard (T3 Code Preview Panel)

- Open this repository in T3 Code and run the `t3.json` script **Token Stats Dashboard** to launch `http://127.0.0.1:4318` directly in T3 Code's built-in Preview Panel.
- Or start it manually:

```bash
npm run dashboard
# Custom port or T3 data directory
node src/server.mjs --port 4318 --data-dir ~/.t3/userdata
```

### 3. Global MCP Server

Register in T3 Code (recommended via `t3_mcp_server_update`) or any stdio MCP client:

- **Command**: `/opt/homebrew/bin/node` (or `C:\Program Files\nodejs\node.exe` on Windows)
- **Args**: `["<install_dir>/src/mcp.mjs"]`

Available tools:
- `get_token_stats_overview`: Global Active/E2E speed, weighted cache hit rate, provider/model/project breakdowns, and live running sessions
- `get_thread_token_stats`: Per-thread token speed & cache hit rate filtered by `threadId` or keyword `query`
- `get_recent_turns`: Recent per-turn metrics including active vs wait duration, `tok/s`, cache hits, and reasoning tokens
- `get_historical_cache_stats`: Long-term cache hit rates & token totals from `usage-scan-cache-v*.json`

> Note: Newly registered global MCP servers activate in **new threads** or after restarting the active agent session.

### 4. CLI

```bash
node src/cli.mjs
node src/cli.mjs --range 7d --provider codex --limit 10
node src/cli.mjs --json
node src/cli.mjs hud
```

---

## Requirements & Project Structure

- **Node.js `>= 22.5.0`** (built-in `node:sqlite`, zero `npm install` needed)
- **macOS `>= 13.0` + `swiftc`** (only required to compile the native macOS HUD)
- **Windows 10/11** (uses built-in PowerShell + WPF + .NET Framework; no compiler required)

```text
t3code-token-stats/
├── macos/
│   ├── T3TokenHUD.swift       # macOS floating capsule + menu bar + SwiftUI popover
│   └── build.sh               # macOS build, ad-hoc sign, and /Applications installer
├── windows/
│   ├── T3TokenHUD.ps1         # Windows WPF floating capsule + tray + popup
│   ├── launch-hud.vbs         # Silent zero-console launcher
│   └── install-startup.ps1    # Start Menu & optional Startup shortcut installer
├── src/
│   ├── stats-engine.mjs       # Read-only SQLite & usage-scan-cache analytics engine
│   ├── hud-bridge.mjs         # Persistent stdio JSON bridge for Windows HUD
│   ├── hud-launcher.mjs       # Cross-platform HUD builder & launcher
│   ├── server.mjs             # HTTP + SSE live dashboard server
│   ├── ui.mjs                 # Zero-CDN single-page Web Dashboard
│   ├── mcp.mjs                # stdio JSON-RPC 2.0 MCP server
│   └── cli.mjs                # CLI entrypoint
├── test/
│   └── stats-engine.test.mjs
├── t3.json                    # T3 Code Preview Panel script config
├── package.json
└── LICENSE
```

## Testing

```bash
npm test
```

## License

[MIT License](./LICENSE)
