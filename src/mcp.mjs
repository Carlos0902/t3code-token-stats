import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { getStats, readUsageScanCache } from './stats-engine.mjs';

const SERVER_INFO = {
  name: 't3code-token-stats',
  version: '0.1.0',
};

const SUPPORTED_PROTOCOL = '2024-11-05';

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

const TOOLS = [
  {
    name: 'get_token_stats_overview',
    description:
      'Query global T3 Code token generation speed (Active tok/s excluding tool wait, and end-to-end E2E tok/s), prompt cache hit rate, breakdowns by provider/model/project, and active running sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        range: {
          type: 'string',
          enum: ['24h', '7d', '30d', 'all'],
          description: 'Time range filter (default: all)',
        },
        provider: {
          type: 'string',
          description: 'Filter by provider (e.g. codex, antigravity, opencode, claude)',
        },
        model: {
          type: 'string',
          description: 'Filter by exact model name',
        },
        projectId: {
          type: 'string',
          description: 'Filter by T3 Code projectId',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_thread_token_stats',
    description:
      'Get token generation speed and prompt cache hit rate grouped by conversation thread, filtered by threadId or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: {
          type: 'string',
          description: 'Exact thread ID',
        },
        query: {
          type: 'string',
          description: 'Case-insensitive keyword matching thread title, project title, model, or provider',
        },
        range: {
          type: 'string',
          enum: ['24h', '7d', '30d', 'all'],
          description: 'Time range filter (default: all)',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Max threads to return (default: 20)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_recent_turns',
    description:
      'Get recent per-turn token generation speeds (Active tok/s, E2E tok/s), tool wait duration, cache hit rate, and token breakdowns.',
    inputSchema: {
      type: 'object',
      properties: {
        range: {
          type: 'string',
          enum: ['24h', '7d', '30d', 'all'],
        },
        provider: { type: 'string' },
        model: { type: 'string' },
        threadId: { type: 'string' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Max turns to return (default: 20)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_historical_cache_stats',
    description:
      'Read local T3 Code usage-scan-cache-v*.json to compute long-term cross-session prompt cache hit rates and token totals (note: scan cache lacks request start timestamps, so tok/s speed is not included).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function formatOverviewMarkdown(stats) {
  const s = stats.summary;
  const lines = [
    `### T3 Code Token Speed & Cache Stats (${stats.filters.range})`,
    `- **Source**: \`${stats.dbPath}\` (${stats.dbExists ? 'connected' : 'not found'})`,
    `- **Turns**: ${s.measuredTurns} measured / ${s.totalTurns} total (${s.unavailableTurns} unavailable, ${s.runningTurns} running)`,
    `- **Weighted Active Speed**: **${fmtSpeed(s.weightedActiveTokPerSec)}** (Median ${fmtSpeed(s.medianActiveTokPerSec)}, P90 ${fmtSpeed(s.p90ActiveTokPerSec)})`,
    `- **Weighted E2E Speed**: ${fmtSpeed(s.weightedE2eTokPerSec)} (Wall ${fmtSec(s.wallSeconds)}, Tool/Input Wait ${fmtSec(s.waitSeconds)}, Active ${fmtSec(s.activeSeconds)})`,
    `- **Weighted Cache Hit Rate**: **${fmtPct(s.weightedCacheHitRate)}** (${fmtNum(s.cachedInputTokens)} cached / ${fmtNum(s.totalInputTokens)} input, ${fmtNum(s.cacheCreationTokens)} cache write)`,
    `- **Total Output Tokens**: ${fmtNum(s.totalOutputTokens)} (incl. ${fmtNum(s.reasoningTokens)} reasoning)`,
  ];

  if (stats.byModel.length > 0) {
    lines.push('', '#### By Model');
    for (const m of stats.byModel) {
      lines.push(
        `- \`${m.provider}/${m.model}\`: Active **${fmtSpeed(m.weightedActiveTokPerSec)}** (Median ${fmtSpeed(m.medianActiveTokPerSec)}, E2E ${fmtSpeed(m.weightedE2eTokPerSec)}) · Cache **${fmtPct(m.weightedCacheHitRate)}** · Turns ${m.measuredTurns}/${m.totalTurns} · Output ${fmtNum(m.totalOutputTokens)}`,
      );
    }
  }

  if (stats.liveRuns.length > 0) {
    lines.push('', `#### Live Sessions (${stats.liveRuns.length})`);
    for (const r of stats.liveRuns) {
      lines.push(
        `- **${r.threadTitle}** (\`${r.provider}/${r.model}\`): Elapsed ${fmtSec(r.elapsedSeconds)} · Cache ${fmtPct(r.cacheHitRate)} · Context ${fmtNum(r.contextUsedTokens)}/${fmtNum(r.contextMaxTokens)}`,
      );
    }
  }

  return lines.join('\n');
}

function handleToolCall(name, args = {}, dataDir) {
  if (name === 'get_token_stats_overview') {
    const stats = getStats({
      dataDir,
      range: args.range || 'all',
      provider: args.provider || undefined,
      model: args.model || undefined,
      projectId: args.projectId || undefined,
      limit: 20,
      includeUsageCache: false,
    });
    const compact = {
      generatedAt: stats.generatedAt,
      filters: stats.filters,
      summary: stats.summary,
      byProvider: stats.byProvider,
      byModel: stats.byModel,
      byProject: stats.byProject,
      liveRuns: stats.liveRuns,
    };
    return {
      content: [
        {
          type: 'text',
          text: `${formatOverviewMarkdown(stats)}\n\n\`\`\`json\n${JSON.stringify(compact, null, 2)}\n\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_thread_token_stats') {
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 20));
    const stats = getStats({
      dataDir,
      range: args.range || 'all',
      threadId: args.threadId || undefined,
      query: args.query || undefined,
      limit: 50,
      includeUsageCache: false,
    });
    const threads = stats.byThread.slice(0, limit);
    const lines = [`### Thread Token Stats (${threads.length} / ${stats.byThread.length} matched)`];
    for (const th of threads) {
      lines.push(
        `- **${th.threadTitle}** (\`${th.threadId}\`, Project: ${th.projectTitle}, Models: ${th.modelsUsed.join(', ')}): Active **${fmtSpeed(th.weightedActiveTokPerSec)}** · E2E ${fmtSpeed(th.weightedE2eTokPerSec)} · Cache **${fmtPct(th.weightedCacheHitRate)}** · Turns ${th.measuredTurns}/${th.totalTurns} · Output ${fmtNum(th.totalOutputTokens)}`,
      );
    }
    return {
      content: [
        {
          type: 'text',
          text: `${lines.join('\n')}\n\n\`\`\`json\n${JSON.stringify({ generatedAt: stats.generatedAt, threads }, null, 2)}\n\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_recent_turns') {
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 20));
    const stats = getStats({
      dataDir,
      range: args.range || 'all',
      provider: args.provider || undefined,
      model: args.model || undefined,
      threadId: args.threadId || undefined,
      limit,
      includeUsageCache: false,
    });
    const lines = [`### Recent ${stats.turns.length} Turns`];
    for (const t of stats.turns) {
      lines.push(
        `- [${t.startedAt || '—'}] **${t.threadTitle}** (\`${t.provider}/${t.model}\`, ${t.status}): Active **${fmtSpeed(t.activeTokPerSec)}** (Active ${fmtSec(t.activeSeconds)} / Wait ${fmtSec(t.waitSeconds)}, E2E ${fmtSpeed(t.e2eTokPerSec)}) · Cache **${fmtPct(t.cacheHitRate)}** (${fmtNum(t.cachedInputTokens)}/${fmtNum(t.inputTokens)}) · Output ${fmtNum(t.outputTokens)} (Reasoning ${fmtNum(t.reasoningTokens)})`,
      );
    }
    return {
      content: [
        {
          type: 'text',
          text: `${lines.join('\n')}\n\n\`\`\`json\n${JSON.stringify({ generatedAt: stats.generatedAt, turns: stats.turns }, null, 2)}\n\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_historical_cache_stats') {
    const cache = readUsageScanCache(dataDir);
    if (!cache) {
      return {
        content: [
          {
            type: 'text',
            text: 'No `usage-scan-cache-v*.json` file found in the local T3 Code userdata directory.',
          },
        ],
      };
    }
    const lines = [
      `### Historical Scan Cache (${cache.file})`,
      `- **Scanned Session Files**: ${fmtNum(cache.filesCount)}`,
      `- **Total Requests**: ${fmtNum(cache.totalRequests)}`,
      `- **Overall Cache Hit Rate**: **${fmtPct(cache.cacheHitRate)}** (${fmtNum(cache.cachedInputTokens)} cached / ${fmtNum(cache.uncachedInputTokens)} uncached / ${fmtNum(cache.cacheWriteTokens)} cache write / ${fmtNum(cache.totalInputTokens)} total input)`,
      `- **Total Output Tokens**: ${fmtNum(cache.outputTokens)} (incl. ${fmtNum(cache.reasoningTokens)} reasoning)`,
      `- **Note**: ${cache.note}`,
      '',
      '#### By Model',
    ];
    for (const m of cache.byModel) {
      lines.push(
        `- \`${m.provider}/${m.model}\`: ${fmtNum(m.requests)} requests · Cache **${fmtPct(m.cacheHitRate)}** · Output ${fmtNum(m.outputTokens)}`,
      );
    }
    return {
      content: [
        {
          type: 'text',
          text: `${lines.join('\n')}\n\n\`\`\`json\n${JSON.stringify(cache, null, 2)}\n\`\`\``,
        },
      ],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendJsonRpc(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function sendResult(id, result) {
  sendJsonRpc({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  sendJsonRpc({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  });
}

/**
 * Start line-delimited JSON-RPC 2.0 MCP server on stdio.
 */
export function startMcpServer(options = {}) {
  const dataDir = options.dataDir;

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      sendError(null, -32700, 'Parse error');
      return;
    }

    if (!msg || typeof msg !== 'object') {
      sendError(null, -32600, 'Invalid Request');
      return;
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const method = msg.method;
    const params = msg.params || {};

    // Notifications (no id) must not receive a JSON-RPC response
    if (!hasId) {
      return;
    }

    try {
      if (method === 'initialize') {
        const clientProtocol =
          typeof params.protocolVersion === 'string' && params.protocolVersion
            ? params.protocolVersion
            : SUPPORTED_PROTOCOL;
        sendResult(msg.id, {
          protocolVersion: clientProtocol,
          capabilities: {
            tools: {},
          },
          serverInfo: SERVER_INFO,
        });
        return;
      }

      if (method === 'ping') {
        sendResult(msg.id, {});
        return;
      }

      if (method === 'tools/list') {
        sendResult(msg.id, { tools: TOOLS });
        return;
      }

      if (method === 'resources/list') {
        sendResult(msg.id, { resources: [] });
        return;
      }

      if (method === 'prompts/list') {
        sendResult(msg.id, { prompts: [] });
        return;
      }

      if (method === 'tools/call') {
        const toolName = params.name;
        const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        try {
          const result = handleToolCall(toolName, toolArgs, dataDir);
          sendResult(msg.id, result);
        } catch (err) {
          sendResult(msg.id, {
            content: [{ type: 'text', text: err?.message || 'Tool execution error' }],
            isError: true,
          });
        }
        return;
      }

      sendError(msg.id, -32601, `Method not found: ${method}`);
    } catch (err) {
      process.stderr.write(`[t3code-token-stats-mcp] Error: ${err?.stack || err}\n`);
      sendError(msg.id, -32603, err?.message || 'Internal error');
    }
  });

  rl.on('close', () => {
    process.exit(0);
  });

  return rl;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  startMcpServer();
}
