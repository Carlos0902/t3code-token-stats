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
      '查询 T3 Code 的全局 Token 生成速度（净模型速度 Active tok/s 与端到端 E2E tok/s）、Prompt 缓存命中率、按 Provider/模型/项目聚合明细以及正在运行中的会话状态。',
    inputSchema: {
      type: 'object',
      properties: {
        range: {
          type: 'string',
          enum: ['24h', '7d', '30d', 'all'],
          description: '统计时间范围，默认 all',
        },
        provider: {
          type: 'string',
          description: '按 Provider 过滤，如 codex、antigravity、opencode、claude',
        },
        model: {
          type: 'string',
          description: '按具体模型名称过滤',
        },
        projectId: {
          type: 'string',
          description: '按 T3 Code projectId 过滤',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_thread_token_stats',
    description:
      '按线程 ID 或关键词（线程标题/项目名/模型名）统计每个会话线程的 Token 速度与缓存命中率。',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: {
          type: 'string',
          description: '精确线程 ID',
        },
        query: {
          type: 'string',
          description: '模糊搜索关键词（匹配线程标题、项目标题、模型名、Provider）',
        },
        range: {
          type: 'string',
          enum: ['24h', '7d', '30d', 'all'],
          description: '时间范围，默认 all',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: '最多返回线程数，默认 20',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_recent_turns',
    description:
      '获取最近若干轮对话的逐轮速度（Active tok/s、E2E tok/s）、等待工具耗时、缓存命中率与 Token 分布明细。',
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
          description: '返回轮次数量，默认 20',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_historical_cache_stats',
    description:
      '读取 T3 Code 本地 usage-scan-cache-v*.json 历史扫描缓存，统计长期跨会话/模型的 Prompt 缓存命中率与 Token 总量（注意：扫描缓存不含开始时间戳，不包含 tok/s）。',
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
    `### T3 Code Token 速度与缓存统计 (${stats.filters.range})`,
    `- **数据源**: \`${stats.dbPath}\` (${stats.dbExists ? '已连接' : '未找到'})`,
    `- **统计轮次**: 有效测速 ${s.measuredTurns} / 总计 ${s.totalTurns}（不可用 ${s.unavailableTurns}，运行中 ${s.runningTurns}）`,
    `- **加权净模型速度 (Active)**: **${fmtSpeed(s.weightedActiveTokPerSec)}**（中位数 ${fmtSpeed(s.medianActiveTokPerSec)}，P90 ${fmtSpeed(s.p90ActiveTokPerSec)}）`,
    `- **加权端到端速度 (E2E)**: ${fmtSpeed(s.weightedE2eTokPerSec)}（总墙钟 ${fmtSec(s.wallSeconds)}，扣除工具/输入等待 ${fmtSec(s.waitSeconds)}，净推理 ${fmtSec(s.activeSeconds)}）`,
    `- **加权缓存命中率**: **${fmtPct(s.weightedCacheHitRate)}**（已命中 ${fmtNum(s.cachedInputTokens)} / 总输入 ${fmtNum(s.totalInputTokens)}，缓存写入 ${fmtNum(s.cacheCreationTokens)}）`,
    `- **累计输出 Token**: ${fmtNum(s.totalOutputTokens)}（含推理 ${fmtNum(s.reasoningTokens)}）`,
  ];

  if (stats.byModel.length > 0) {
    lines.push('', '#### 按模型汇总');
    for (const m of stats.byModel) {
      lines.push(
        `- \`${m.provider}/${m.model}\`: 净速度 **${fmtSpeed(m.weightedActiveTokPerSec)}** (中位 ${fmtSpeed(m.medianActiveTokPerSec)}, E2E ${fmtSpeed(m.weightedE2eTokPerSec)}) · 缓存命中 **${fmtPct(m.weightedCacheHitRate)}** · 有效轮次 ${m.measuredTurns}/${m.totalTurns} · 输出 ${fmtNum(m.totalOutputTokens)}`,
      );
    }
  }

  if (stats.liveRuns.length > 0) {
    lines.push('', `#### 运行中会话 (${stats.liveRuns.length})`);
    for (const r of stats.liveRuns) {
      lines.push(
        `- **${r.threadTitle}** (\`${r.provider}/${r.model}\`): 已耗时 ${fmtSec(r.elapsedSeconds)} · 缓存命中 ${fmtPct(r.cacheHitRate)} · 上下文 ${fmtNum(r.contextUsedTokens)}/${fmtNum(r.contextMaxTokens)}`,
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
    const lines = [`### 线程维度 Token 统计 (匹配 ${threads.length} / ${stats.byThread.length} 个线程)`];
    for (const th of threads) {
      lines.push(
        `- **${th.threadTitle}** (\`${th.threadId}\`, 项目: ${th.projectTitle}, 模型: ${th.modelsUsed.join(', ')}): 净速度 **${fmtSpeed(th.weightedActiveTokPerSec)}** · E2E ${fmtSpeed(th.weightedE2eTokPerSec)} · 缓存命中 **${fmtPct(th.weightedCacheHitRate)}** · 轮次 ${th.measuredTurns}/${th.totalTurns} · 输出 ${fmtNum(th.totalOutputTokens)}`,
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
    const lines = [`### 最近 ${stats.turns.length} 轮明细`];
    for (const t of stats.turns) {
      lines.push(
        `- [${t.startedAt || '—'}] **${t.threadTitle}** (\`${t.provider}/${t.model}\`, ${t.status}): 净速度 **${fmtSpeed(t.activeTokPerSec)}** (净 ${fmtSec(t.activeSeconds)} / 等待 ${fmtSec(t.waitSeconds)}, E2E ${fmtSpeed(t.e2eTokPerSec)}) · 缓存命中 **${fmtPct(t.cacheHitRate)}** (${fmtNum(t.cachedInputTokens)}/${fmtNum(t.inputTokens)}) · 输出 ${fmtNum(t.outputTokens)} (推理 ${fmtNum(t.reasoningTokens)})`,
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
            text: '未在本地 T3 Code 数据目录中找到 `usage-scan-cache-v*.json` 文件。',
          },
        ],
      };
    }
    const lines = [
      `### 历史扫描缓存统计 (${cache.file})`,
      `- **扫描会话文件数**: ${fmtNum(cache.filesCount)}`,
      `- **底层请求总数**: ${fmtNum(cache.totalRequests)}`,
      `- **总体缓存命中率**: **${fmtPct(cache.cacheHitRate)}**（已缓存 ${fmtNum(cache.cachedInputTokens)} / 未缓存 ${fmtNum(cache.uncachedInputTokens)} / 写入 ${fmtNum(cache.cacheWriteTokens)} / 总输入 ${fmtNum(cache.totalInputTokens)}）`,
      `- **累计输出 Token**: ${fmtNum(cache.outputTokens)}（含推理 ${fmtNum(cache.reasoningTokens)}）`,
      `- **说明**: ${cache.note}`,
      '',
      '#### 按模型明细',
    ];
    for (const m of cache.byModel) {
      lines.push(
        `- \`${m.provider}/${m.model}\`: 请求 ${fmtNum(m.requests)} 次 · 缓存命中 **${fmtPct(m.cacheHitRate)}** · 输出 ${fmtNum(m.outputTokens)}`,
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
