# T3 Code Token Stats

Zero-dependency **token generation speed (`tok/s`) and prompt cache hit rate plugin** for [T3 Code](https://github.com/pingdotgg/t3code) — **strictly read-only**, leaving official T3 Code Nightly installs 100% untouched with zero update conflicts.

One shared analytics engine powering 4 interfaces across **macOS and Windows**:
- **Native Floating Capsule HUD + Tray / Menu Bar (macOS & Windows 10/11)** — draggable translucent pill anywhere on screen (including right next to T3 Code's composer model selector) with live `tok/s`, cache hit rate, and one-click detail popup
- **Global MCP Server** — query live & historical speed/cache metrics inside any T3 Code, Claude Code, Codex, OpenCode, or Antigravity conversation
- **Live Web Dashboard** — embeddable inside T3 Code's built-in Preview Panel via `t3.json`, with live SSE updates
- **CLI** — instant terminal summary & JSON export

---

## 🤖 One-Click Install (Paste into T3 Code or Any AI Agent)

> Copy and paste this prompt into **T3 Code** (or Claude Code / Codex / OpenCode / Antigravity) — the agent will auto-detect your OS and environment:

```text
Install and enable https://github.com/Carlos0902/t3code-token-stats.git for my OS and environment:
1. Clone (or pull) into ~/.t3code-token-stats, verify Node.js >= 22.5, and register global MCP server "t3code-token-stats" pointing to <install_dir>/src/mcp.mjs using a permanent node binary path (prefer t3_mcp_server_update in T3 Code).
2. Auto-detect my OS and set up & launch the native Floating Capsule HUD (`node src/hud-launcher.mjs --build --install` then `node src/hud-launcher.mjs` for macOS/Windows; fall back to Web Dashboard on other OSes).
3. Run `npm test` and `node src/cli.mjs --limit 5` to verify, then briefly summarize my stats and how to use the HUD, MCP tools, and Web Dashboard (http://127.0.0.1:4318).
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
- Right-click **Capsule Font Size** to choose 12, 14, 16, 20, or 24 (default 16). The HUD saves your selection.
- In **Latest Turn** mode the HUD follows the selected T3 conversation. **Live** uses turn-level token counts. **Last** shows the latest measured speed for that conversation when live turn totals are unavailable. **ctx** shows reported context utilization. On macOS enable Accessibility for T3 Token HUD in System Settings so it can read the focused T3 window title.
- To update an existing Mac installation, quit the HUD, run `git pull --ff-only` and `node src/hud-launcher.mjs --build --install` in the checkout, then run `open "/Applications/T3 Token HUD.app"`.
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
