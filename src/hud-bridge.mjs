import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { getDbFingerprint, getStats, resolveDataDir } from './stats-engine.mjs';

function compactModel(m) {
  return {
    provider: m.provider,
    model: m.model,
    totalTurns: m.totalTurns,
    measuredTurns: m.measuredTurns,
    unavailableTurns: m.unavailableTurns,
    runningTurns: m.runningTurns,
    totalInputTokens: m.totalInputTokens,
    cachedInputTokens: m.cachedInputTokens,
    cacheCreationTokens: m.cacheCreationTokens,
    uncachedInputTokens: m.uncachedInputTokens,
    totalOutputTokens: m.totalOutputTokens,
    reasoningTokens: m.reasoningTokens,
    activeSeconds: m.activeSeconds,
    wallSeconds: m.wallSeconds,
    waitSeconds: m.waitSeconds,
    weightedActiveTokPerSec: m.weightedActiveTokPerSec,
    weightedE2eTokPerSec: m.weightedE2eTokPerSec,
    medianActiveTokPerSec: m.medianActiveTokPerSec,
    p90ActiveTokPerSec: m.p90ActiveTokPerSec,
    weightedCacheHitRate: m.weightedCacheHitRate,
  };
}

function compactTurn(t) {
  if (!t) return null;
  return {
    providerTurnId: t.providerTurnId,
    threadId: t.threadId,
    threadTitle: t.threadTitle,
    projectId: t.projectId,
    projectTitle: t.projectTitle,
    provider: t.provider,
    model: t.model,
    status: t.status,
    usageSource: t.usageSource,
    startedAt: t.startedAt,
    completedAt: t.completedAt,
    totalSeconds: t.totalSeconds,
    waitSeconds: t.waitSeconds,
    activeSeconds: t.activeSeconds,
    inputTokens: t.inputTokens,
    cachedInputTokens: t.cachedInputTokens,
    cacheCreationTokens: t.cacheCreationTokens,
    uncachedInputTokens: t.uncachedInputTokens,
    outputTokens: t.outputTokens,
    reasoningTokens: t.reasoningTokens,
    usedTokens: t.usedTokens,
    maxTokens: t.maxTokens,
    cacheHitRate: t.cacheHitRate,
    e2eTokPerSec: t.e2eTokPerSec,
    activeTokPerSec: t.activeTokPerSec,
    isSpeedMeasured: t.isSpeedMeasured,
  };
}

/**
 * Build a compact HUD payload matching the native macOS HUD StatsPayload contract.
 */
export function buildHudPayload(options = {}) {
  const range = options.range && typeof options.range === 'string' ? options.range : 'all';
  const dataDir = resolveDataDir(options.dataDir);
  const includeExtraSummaries = Boolean(options.includeExtraSummaries);

  const stats = getStats({
    dataDir,
    range,
    limit: 12,
    windowTitle: options.windowTitle,
    includeUsageCache: false,
  });

  // stats.turns is newest-first; pick newest speed-measured turn or newest non-running turn
  const turns = typeof options.windowTitle === 'string'
    ? (stats.windowTurns || []).reverse()
    : stats.turns;
  const liveRuns = typeof options.windowTitle === 'string'
    ? stats.liveRuns.filter((run) => run.threadId === turns[0]?.threadId)
    : stats.liveRuns;
  const latestTurn =
    turns.find((t) => t.isSpeedMeasured) ||
    turns.find((t) => t.status !== 'running') ||
    null;

  const activeThreadId =
    liveRuns.at(-1)?.threadId || turns[0]?.threadId;

  const activeThreadRaw = activeThreadId
    ? stats.byThread.find((th) => th.threadId === activeThreadId) || null
    : null;

  const activeThread = activeThreadRaw
    ? {
        threadId: activeThreadRaw.threadId,
        threadTitle: activeThreadRaw.threadTitle,
        projectTitle: activeThreadRaw.projectTitle,
        totalTurns: activeThreadRaw.totalTurns,
        measuredTurns: activeThreadRaw.measuredTurns,
        totalInputTokens: activeThreadRaw.totalInputTokens,
        cachedInputTokens: activeThreadRaw.cachedInputTokens,
        totalOutputTokens: activeThreadRaw.totalOutputTokens,
        weightedActiveTokPerSec: activeThreadRaw.weightedActiveTokPerSec,
        weightedE2eTokPerSec: activeThreadRaw.weightedE2eTokPerSec,
        weightedCacheHitRate: activeThreadRaw.weightedCacheHitRate,
        lastActivityAt: activeThreadRaw.lastActivityAt,
      }
    : null;

  let summary24h = null;
  let summaryAll = null;
  if (includeExtraSummaries) {
    summary24h =
      range === '24h'
        ? stats.summary
        : getStats({ dataDir, range: '24h', limit: 1, includeUsageCache: false }).summary;
    summaryAll =
      range === 'all'
        ? stats.summary
        : getStats({ dataDir, range: 'all', limit: 1, includeUsageCache: false }).summary;
  }

  return {
    generatedAt: stats.generatedAt,
    dataDir: stats.dataDir,
    dbPath: stats.dbPath,
    dbExists: stats.dbExists,
    range: stats.filters.range,
    summary: stats.summary,
    liveRuns,
    windowTurn: typeof options.windowTitle === 'string' ? compactTurn(turns[0]) : null,
    byModel: stats.byModel.slice(0, 8).map(compactModel),
    latestTurn: compactTurn(latestTurn),
    activeThread,
    recentTurns: stats.turns.map(compactTurn),
    summary24h,
    summaryAll,
  };
}

/**
 * Start a newline-delimited JSON stdin/stdout bridge for native desktop HUDs (e.g., Windows WPF).
 */
export function startHudBridge(options = {}) {
  const dataDir = resolveDataDir(options.dataDir);
  let lastFingerprint = null;
  let lastRange = null;
  let lastWindowTitle;
  let lastLiveCount = 0;

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    let req;
    try {
      req = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ ok: false, error: 'Invalid JSON' })}\n`);
      return;
    }

    try {
      if (req.cmd === 'ping') {
        process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
        return;
      }

      if (req.cmd === 'poll') {
        const range = typeof req.range === 'string' && req.range ? req.range : 'all';
        const force = Boolean(req.force);
        const includeExtraSummaries = Boolean(req.includeExtraSummaries);
        const fp = getDbFingerprint(dataDir);

        if (!force && fp === lastFingerprint && range === lastRange && req.windowTitle === lastWindowTitle && lastLiveCount === 0) {
          process.stdout.write(`${JSON.stringify({ changed: false })}\n`);
          return;
        }

        const payload = buildHudPayload({ dataDir, range, includeExtraSummaries, windowTitle: req.windowTitle });
        lastWindowTitle = req.windowTitle;
        lastFingerprint = fp;
        lastRange = range;
        lastLiveCount = Array.isArray(payload.liveRuns) ? payload.liveRuns.length : 0;
        process.stdout.write(`${JSON.stringify({ changed: true, payload })}\n`);
        return;
      }

      process.stdout.write(`${JSON.stringify({ ok: false, error: `Unknown cmd: ${req.cmd}` })}\n`);
    } catch (err) {
      process.stderr.write(`[hud-bridge] Error: ${err?.stack || err}\n`);
      process.stdout.write(`${JSON.stringify({ ok: false, error: err?.message || 'Internal error' })}\n`);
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
  const args = process.argv.slice(2);
  let dataDir;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--data-dir' && args[i + 1]) {
      dataDir = args[++i];
    }
  }
  startHudBridge({ dataDir });
}
