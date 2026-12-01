#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { getStats } from './stats-engine.mjs';
import { createDashboardServer } from './server.mjs';
import { startMcpServer } from './mcp.mjs';

function fmtNum(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return Math.round(Number(n)).toLocaleString('en-US');
}

function fmtSpeed(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `${Number(v).toFixed(1)} tok/s`;
}

function fmtPct(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `${(Number(v) * 100).toFixed(1)}%`;
}

function fmtSec(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `${Number(v).toFixed(1)}s`;
}

function printHelp() {
  console.log(`T3 Code Token 速度与缓存命中率统计 CLI

用法:
  t3-token-stats [summary] [选项]   输出终端统计摘要（默认命令）
  t3-token-stats serve [选项]       启动本地 Web 仪表盘（含 SSE 实时推送）
  t3-token-stats mcp [选项]         启动 stdio MCP 服务器

通用选项:
  --data-dir <path>   指定 T3 userdata 目录（默认 ~/.t3/userdata）
  --range <24h|7d|30d|all>  时间范围（默认 all）
  --provider <name>   按 Provider 过滤
  --model <name>      按模型过滤
  --project-id <id>   按项目 ID 过滤
  --thread-id <id>    按线程 ID 过滤
  --query <text>      关键词搜索
  --limit <n>         显示最近轮次数量（默认 10）
  --json              以 JSON 格式输出
  --port <port>       Web 服务端口（默认 4318）
  --host <host>       Web 服务监听地址（默认 127.0.0.1）
  -h, --help          显示帮助`);
}

function parseArgs(argv) {
  const opts = {
    command: 'summary',
    range: 'all',
    limit: 10,
    json: false,
  };

  let idx = 0;
  if (argv[0] && !argv[0].startsWith('-')) {
    opts.command = argv[0];
    idx = 1;
  }

  for (; idx < argv.length; idx += 1) {
    const a = argv[idx];
    if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--range' && argv[idx + 1]) {
      opts.range = argv[++idx];
    } else if (a === '--provider' && argv[idx + 1]) {
      opts.provider = argv[++idx];
    } else if (a === '--model' && argv[idx + 1]) {
      opts.model = argv[++idx];
    } else if (a === '--project-id' && argv[idx + 1]) {
      opts.projectId = argv[++idx];
    } else if (a === '--thread-id' && argv[idx + 1]) {
      opts.threadId = argv[++idx];
    } else if (a === '--query' && argv[idx + 1]) {
      opts.query = argv[++idx];
    } else if (a === '--limit' && argv[idx + 1]) {
      opts.limit = Number(argv[++idx]);
    } else if (a === '--data-dir' && argv[idx + 1]) {
      opts.dataDir = argv[++idx];
    } else if (a === '--port' && argv[idx + 1]) {
      opts.port = Number(argv[++idx]);
    } else if (a === '--host' && argv[idx + 1]) {
      opts.host = argv[++idx];
    }
  }
  return opts;
}

function printSummaryReport(stats) {
  const s = stats.summary;
  console.log(`\n=== T3 Code Token 速度与缓存命中率统计 (range=${stats.filters.range}) ===`);
  console.log(`数据源: ${stats.dbPath} (${stats.dbExists ? 'OK' : 'MISSING'})`);
  console.log(
    `轮次:   有效测速 ${s.measuredTurns} / 总计 ${s.totalTurns} (不可用 ${s.unavailableTurns}, 运行中 ${s.runningTurns})`,
  );
  console.log(
    `净速度: ${fmtSpeed(s.weightedActiveTokPerSec)} (加权) | 中位 ${fmtSpeed(s.medianActiveTokPerSec)} | P90 ${fmtSpeed(s.p90ActiveTokPerSec)}`,
  );
  console.log(
    `E2E速度:${fmtSpeed(s.weightedE2eTokPerSec)} (墙钟 ${fmtSec(s.wallSeconds)}, 扣除工具等待 ${fmtSec(s.waitSeconds)}, 净推理 ${fmtSec(s.activeSeconds)})`,
  );
  console.log(
    `缓存命中: ${fmtPct(s.weightedCacheHitRate)} (已命中 ${fmtNum(s.cachedInputTokens)} / 总输入 ${fmtNum(s.totalInputTokens)})`,
  );
  console.log(
    `累计输出: ${fmtNum(s.totalOutputTokens)} tokens (含推理 ${fmtNum(s.reasoningTokens)})`,
  );

  if (stats.byModel.length > 0) {
    console.log('\n--- 按模型汇总 ---');
    for (const m of stats.byModel) {
      console.log(
        `  ${m.provider}/${m.model}: 净速度 ${fmtSpeed(m.weightedActiveTokPerSec)} (中位 ${fmtSpeed(m.medianActiveTokPerSec)}) | E2E ${fmtSpeed(m.weightedE2eTokPerSec)} | 缓存命中 ${fmtPct(m.weightedCacheHitRate)} | 轮次 ${m.measuredTurns}/${m.totalTurns} | 输出 ${fmtNum(m.totalOutputTokens)}`,
      );
    }
  }

  if (stats.turns.length > 0) {
    console.log(`\n--- 最近 ${stats.turns.length} 轮明细 ---`);
    for (const t of stats.turns) {
      console.log(
        `  [${t.startedAt || '—'}] ${t.provider}/${t.model} (${t.status}) | 净 ${fmtSpeed(t.activeTokPerSec)} | E2E ${fmtSpeed(t.e2eTokPerSec)} | 命中 ${fmtPct(t.cacheHitRate)} | 输出 ${fmtNum(t.outputTokens)} | 线程: ${t.threadTitle}`,
      );
    }
  }

  if (stats.usageCache) {
    const uc = stats.usageCache;
    console.log(
      `\n--- 历史扫描缓存 (${uc.file}) ---\n  请求 ${fmtNum(uc.totalRequests)} 次 | 缓存命中率 ${fmtPct(uc.cacheHitRate)} (已命中 ${fmtNum(uc.cachedInputTokens)} / 总输入 ${fmtNum(uc.totalInputTokens)}) | 输出 ${fmtNum(uc.outputTokens)}`,
    );
  }
  console.log('');
}

export function runCli(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.command === 'serve') {
    const server = createDashboardServer({
      port: opts.port,
      host: opts.host,
      dataDir: opts.dataDir,
    });
    server.listen().then(({ url }) => {
      console.log(`T3 Code Token Stats Dashboard listening on ${url}`);
    });
    const shutdown = () => server.close().then(() => process.exit(0));
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (opts.command === 'mcp') {
    startMcpServer({ dataDir: opts.dataDir });
    return;
  }

  const stats = getStats({
    dataDir: opts.dataDir,
    range: opts.range,
    provider: opts.provider,
    model: opts.model,
    projectId: opts.projectId,
    threadId: opts.threadId,
    query: opts.query,
    limit: opts.limit,
  });

  if (opts.json) {
    console.log(JSON.stringify(stats, null, 2));
  } else {
    printSummaryReport(stats);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  runCli();
}
