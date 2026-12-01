# T3 Code Token Stats

零第三方依赖的 **T3 Code Token 生成速度（`tok/s`）与 Prompt 缓存命中率统计插件**——**完全只读、不改任何 T3 Code 官方客户端文件**，官方 Nightly 更新零冲突。

一套引擎同时提供 4 种使用形态：
- **macOS 原生悬浮胶囊 HUD + 顶部菜单栏**（SwiftUI + AppKit，可拖放到聊天输入框模型选择器左侧，实时显示 `tok/s` 与缓存命中率）
- **全局 MCP 服务器**（在任意 T3 Code / Claude Code / Codex / OpenCode / Antigravity 对话中直接查询统计）
- **实时 Web 仪表盘**（支持通过 `t3.json` 嵌入 T3 Code 内置预览面板，SSE 自动刷新）
- **命令行 CLI**（终端速查汇总与 JSON 导出）

---

## 🤖 一键安装（直接复制发给 T3 Code 或任意 AI Agent）

> 把下面整段提示词直接发给 **T3 Code**（或 Claude Code / Codex / OpenCode / Antigravity），Agent 会自动完成拉取代码、注册全局 MCP、编译启动 macOS 悬浮 HUD 与运行校验：

```text
请帮我安装并启用开源插件 t3code-token-stats（仓库地址：https://github.com/Carlos0902/t3code-token-stats.git），步骤如下：
1. 检查当前 Node.js 版本是否 >= 22.5（需支持内置 node:sqlite），并定位一个稳定的 node 可执行文件绝对路径（如 /opt/homebrew/bin/node、/usr/local/bin/node 或 ~/.local/share/fnm/aliases/default/bin/node，不要使用临时的 fnm_multishells 路径）。
2. 将仓库克隆到 ~/.t3code-token-stats（如果该目录已存在则执行 git pull 更新）。
3. 为我注册全局 MCP 服务器：名称为 t3code-token-stats，command 为上一步找到的稳定 node 绝对路径，args 为 ["<安装目录>/src/mcp.mjs"]，enabled 为 true（若当前在 T3 Code 中运行，请优先使用 t3_mcp_server_update 工具完成全局注册并确认生效）。
4. 如果当前系统是 macOS 且存在 swiftc，进入安装目录执行 bash macos/build.sh --install 编译签名并安装 T3 Token HUD.app 到 /Applications，然后启动它（open "/Applications/T3 Token HUD.app"）。
5. 在安装目录运行 node --test test/*.test.mjs 和 node src/cli.mjs --range all --limit 5 验证功能正常，最后告诉我当前实测的统计概览、HUD 使用方法，以及如何在新建对话中调用 MCP 工具和打开 Web 仪表盘（http://127.0.0.1:4318）。
```

<details>
<summary>English One-Click Agent Install Prompt (Click to expand)</summary>

```text
Please install and enable the open-source plugin t3code-token-stats (https://github.com/Carlos0902/t3code-token-stats.git) for me:
1. Verify Node.js >= 22.5 (for built-in node:sqlite) and locate a permanent node binary path (e.g. /opt/homebrew/bin/node, /usr/local/bin/node, or ~/.local/share/fnm/aliases/default/bin/node — avoid ephemeral fnm_multishells paths).
2. Clone the repository into ~/.t3code-token-stats (or run git pull if it already exists).
3. Register the global MCP server named "t3code-token-stats" with command=<permanent node path>, args=["<install_dir>/src/mcp.mjs"], enabled=true (use t3_mcp_server_update if running inside T3 Code).
4. If on macOS with swiftc available, run `bash macos/build.sh --install` inside the install directory to compile and install "T3 Token HUD.app" into /Applications, then launch it via `open "/Applications/T3 Token HUD.app"`.
5. Run `node --test test/*.test.mjs` and `node src/cli.mjs --range all --limit 5` to verify, and summarize the measured overview plus how to use the HUD, MCP tools, and Web Dashboard (http://127.0.0.1:4318).
```

</details>

---

## 核心特性与指标口径

插件以**严格只读（Read-Only）**方式按次开关 `~/.t3/userdata/statev2.sqlite`（不占用长连接，不阻塞 T3 Code 的 SQLite WAL 检查点），并读取最高版本的 `usage-scan-cache-v*.json`：

- **净模型速度（Active `tok/s`）**：通过区间并集精确扣除同一轮内非模型等待项（`command_execution`、`dynamic_tool`、`web_search`、`file_search`、`file_change`、`user_input_request`）耗时后，计算 `outputTokens / activeSeconds`。
- **端到端速度（E2E `tok/s`）**：按轮次墙钟总耗时计算 `outputTokens / totalSeconds`。
- **Prompt 缓存命中率（Cache Hit Rate）**：`cachedInputTokens / max(inputTokens, cachedInputTokens + cacheCreationTokens)`，支持按 Token 加权汇总以及各模型的中位数、P90 速度。
- **历史扫描缓存**：解析 `~/.t3/userdata/usage-scan-cache-v*.json` 统计跨会话长期请求数与缓存命中率（注：扫描缓存无请求开始时间戳，因此仅统计缓存与用量，不计算 `tok/s`）。

---

## 手动安装与使用方式

```bash
git clone https://github.com/Carlos0902/t3code-token-stats.git ~/.t3code-token-stats
cd ~/.t3code-token-stats
```

### 1. macOS 原生悬浮胶囊 HUD + 菜单栏

完全独立于官方 `T3 Code (Nightly).app`，支持自由拖拽到聊天输入框底部（模型选择器左侧）并记忆坐标，点击不抢占输入框焦点。

```bash
# 编译生成 dist/T3 Token HUD.app（加上 --install 可同步安装到 /Applications）
npm run hud:build
# 或：bash macos/build.sh --install

# 启动 HUD
npm run hud
```

- **左键点击胶囊 / 顶部菜单栏图标**：展开 SwiftUI 详情弹窗（查看运行中/最近一轮、切换 `24h / 7d / 30d / 全部`、Top 4 模型明细、一键拉起 Web 仪表盘）。
- **右键菜单**：切换 **仅 T3 Code 前台时显示**、胶囊显示模式（最近一轮 / 活跃线程 / 24h / 全局汇总）或重置位置。

### 2. Web 实时仪表盘（支持嵌入 T3 Code 预览面板）

- 在 T3 Code 中打开本项目目录后，点击 `t3.json` 脚本 **Token Stats Dashboard** 即可启动 `http://127.0.0.1:4318` 并自动在内置预览面板打开。
- 或直接在终端启动：

```bash
npm run dashboard
# 自定义端口或数据目录
node src/server.mjs --port 4318 --data-dir ~/.t3/userdata
```

### 3. 全局 MCP 工具

将以下配置注册到 T3 Code（推荐在 T3 Code 对话中通过 `t3_mcp_server_update` 注册）或其它支持 stdio MCP 的客户端：

- **Command**: `/opt/homebrew/bin/node`（或本机永久 `node` 路径）
- **Args**: `["~/.t3code-token-stats/src/mcp.mjs"]`（需展开为绝对路径）

可用工具：
- `get_token_stats_overview`：查询全局净速度、E2E 速度、缓存命中率、按模型/Provider/项目汇总及运行中会话
- `get_thread_token_stats`：按线程 ID 或关键词统计各线程 Token 速度与缓存命中率
- `get_recent_turns`：查看最近各轮对话的逐轮速度、等待耗时与缓存命中明细
- `get_historical_cache_stats`：读取 `usage-scan-cache-v*.json` 历史长期缓存统计

> 提示：新注册的全局 MCP 服务器会在**新建线程**或**重启当前 Agent 会话**后生效。

### 4. 命令行 CLI

```bash
node src/cli.mjs
node src/cli.mjs --range 7d --provider codex --limit 10
node src/cli.mjs --json
```

---

## 环境要求与目录结构

- **Node.js `>= 22.5.0`**（依赖内置 `node:sqlite`，无需 `npm install`）
- **macOS `>= 13.0` + Swift 编译器**（仅编译原生 HUD 需要；Web 仪表盘、MCP 与 CLI 全平台可用）

```text
t3code-token-stats/
├── macos/
│   ├── T3TokenHUD.swift    # macOS 原生悬浮胶囊 + 菜单栏 + SwiftUI 详情弹窗
│   └── build.sh            # 编译、签名与安装脚本
├── src/
│   ├── stats-engine.mjs    # 只读 SQLite & usage-scan-cache 统计核心
│   ├── server.mjs          # HTTP + SSE 实时服务
│   ├── ui.mjs              # 零外部依赖单页 Web 仪表盘
│   ├── mcp.mjs             # stdio JSON-RPC 2.0 MCP 服务器
│   └── cli.mjs             # 命令行入口
├── test/
│   └── stats-engine.test.mjs
├── t3.json                 # T3 Code 内置预览脚本配置
├── package.json
└── LICENSE
```

## 测试

```bash
npm test
```

## 开源协议

[MIT License](./LICENSE)
