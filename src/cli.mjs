#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { getStats } from './stats-engine.mjs';
import { createDashboardServer } from './server.mjs';
import { startMcpServer } from './mcp.mjs';
import { launchHud } from './hud-launcher.mjs';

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
  console.log(`T3 Code Token Speed & Cache Hit Rate CLI

Usage:
  t3-token-stats [summary] [options]   Print terminal stats summary (default)
  t3-token-stats serve [options]       Start local Web Dashboard (with live SSE)
  t3-token-stats mcp [options]         Start stdio JSON-RPC MCP server
  t3-token-stats hud [options]         Launch native Floating Capsule HUD (macOS / Windows)

Options:
  --data-dir <path>         Path to T3 userdata directory (default: ~/.t3/userdata)
  --range <24h|7d|30d|all>  Time range filter (default: all)
  --provider <name>         Filter by provider
  --model <name>            Filter by model name
  --project-id <id>         Filter by project ID
  --thread-id <id>          Filter by thread ID
  --query <text>            Keyword filter
  --limit <n>               Number of recent turns to display (default: 10)
  --json                    Output raw JSON
  --build                   Build / verify native HUD bundle before launching
  --install                 Install native HUD shortcut/app (macOS /Applications, Windows Start Menu)
  --port <port>             Web dashboard port (default: 4318)
  --host <host>             Web dashboard bind host (default: 127.0.0.1)
  -h, --help                Show help`);
}

function parseArgs(argv) {
  const opts = {
    command: 'summary',
    range: 'all',
    limit: 10,
    json: false,
    build: false,
    install: false,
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
    } else if (a === '--build') {
      opts.build = true;
    } else if (a === '--install') {
      opts.install = true;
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
  console.log(`\n=== T3 Code Token Speed & Cache Hit Rate Stats (range=${stats.filters.range}) ===`);
  console.log(`Source:     ${stats.dbPath} (${stats.dbExists ? 'OK' : 'MISSING'})`);
  console.log(
    `Turns:      ${s.measuredTurns} measured / ${s.totalTurns} total (${s.unavailableTurns} unavailable, ${s.runningTurns} running)`,
  );
  console.log(
    `Active:     ${fmtSpeed(s.weightedActiveTokPerSec)} (weighted) | Median ${fmtSpeed(s.medianActiveTokPerSec)} | P90 ${fmtSpeed(s.p90ActiveTokPerSec)}`,
  );
  console.log(
    `E2E:        ${fmtSpeed(s.weightedE2eTokPerSec)} (wall ${fmtSec(s.wallSeconds)}, wait ${fmtSec(s.waitSeconds)}, active ${fmtSec(s.activeSeconds)})`,
  );
  console.log(
    `Cache Hit:  ${fmtPct(s.weightedCacheHitRate)} (${fmtNum(s.cachedInputTokens)} cached / ${fmtNum(s.totalInputTokens)} input)`,
  );
  console.log(
    `Output:     ${fmtNum(s.totalOutputTokens)} tokens (incl. ${fmtNum(s.reasoningTokens)} reasoning)`,
  );

  if (stats.byModel.length > 0) {
    console.log('\n--- By Model ---');
    for (const m of stats.byModel) {
      console.log(
        `  ${m.provider}/${m.model}: Active ${fmtSpeed(m.weightedActiveTokPerSec)} (Median ${fmtSpeed(m.medianActiveTokPerSec)}) | E2E ${fmtSpeed(m.weightedE2eTokPerSec)} | Cache ${fmtPct(m.weightedCacheHitRate)} | Turns ${m.measuredTurns}/${m.totalTurns} | Out ${fmtNum(m.totalOutputTokens)}`,
      );
    }
  }

  if (stats.turns.length > 0) {
    console.log(`\n--- Recent ${stats.turns.length} Turns ---`);
    for (const t of stats.turns) {
      console.log(
        `  [${t.startedAt || '—'}] ${t.provider}/${t.model} (${t.status}) | Active ${fmtSpeed(t.activeTokPerSec)} | E2E ${fmtSpeed(t.e2eTokPerSec)} | Cache ${fmtPct(t.cacheHitRate)} | Out ${fmtNum(t.outputTokens)} | Thread: ${t.threadTitle}`,
      );
    }
  }

  if (stats.usageCache) {
    const uc = stats.usageCache;
    console.log(
      `\n--- Historical Scan Cache (${uc.file}) ---\n  ${fmtNum(uc.totalRequests)} requests | Cache Hit ${fmtPct(uc.cacheHitRate)} (${fmtNum(uc.cachedInputTokens)} / ${fmtNum(uc.totalInputTokens)}) | Output ${fmtNum(uc.outputTokens)}`,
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

  if (opts.command === 'hud') {
    launchHud({ build: opts.build, install: opts.install, dataDir: opts.dataDir });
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
