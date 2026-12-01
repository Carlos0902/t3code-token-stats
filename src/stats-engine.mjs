import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_DATA_DIR = path.join(os.homedir(), '.t3', 'userdata');

const WAIT_ITEM_TYPES = new Set([
  'command_execution',
  'dynamic_tool',
  'web_search',
  'file_search',
  'file_change',
  'user_input_request',
]);

const RANGE_MS = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

/**
 * Resolve T3 Code userdata directory.
 * Checks explicit override, T3_DATA_DIR, T3CODE_HOME/userdata, then ~/.t3/userdata.
 */
export function resolveDataDir(overrideDir) {
  if (overrideDir && typeof overrideDir === 'string' && overrideDir.trim()) {
    return path.resolve(overrideDir.trim());
  }
  if (process.env.T3_DATA_DIR && process.env.T3_DATA_DIR.trim()) {
    return path.resolve(process.env.T3_DATA_DIR.trim());
  }
  if (process.env.T3CODE_HOME && process.env.T3CODE_HOME.trim()) {
    return path.resolve(process.env.T3CODE_HOME.trim(), 'userdata');
  }
  return DEFAULT_DATA_DIR;
}

/**
 * Parse ISO timestamp or epoch milliseconds safely.
 */
function parseTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== 'string' || !value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function safeJsonParse(raw) {
  if (typeof raw !== 'string' || !raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toNonNegNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Merge overlapping or adjacent [startMs, endMs] intervals and return total duration in milliseconds.
 */
export function mergeIntervals(intervals) {
  if (!Array.isArray(intervals) || intervals.length === 0) {
    return 0;
  }
  const valid = [];
  for (const item of intervals) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const start = Number(item[0]);
    const end = Number(item[1]);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      valid.push([start, end]);
    }
  }
  if (valid.length === 0) {
    return 0;
  }
  valid.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  let totalMs = 0;
  let curStart = valid[0][0];
  let curEnd = valid[0][1];

  for (let i = 1; i < valid.length; i += 1) {
    const [s, e] = valid[i];
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      totalMs += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  totalMs += curEnd - curStart;
  return totalMs;
}

function safeStat(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `${Math.trunc(st.mtimeMs)}:${st.size}`;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return 'missing';
    }
    return 'error';
  }
}

/**
 * Return a cheap fingerprint string for statev2.sqlite + statev2.sqlite-wal to drive SSE updates.
 */
export function getDbFingerprint(overrideDir) {
  const dataDir = resolveDataDir(overrideDir);
  const mainStat = safeStat(path.join(dataDir, 'statev2.sqlite'));
  const walStat = safeStat(path.join(dataDir, 'statev2.sqlite-wal'));
  return `${mainStat}|${walStat}`;
}

/**
 * Compute percentile (0..1) on a sorted ascending array of finite numbers.
 */
function percentileSorted(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function hasAnyTokenUsage(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return (
    toNonNegNumber(obj.inputTokens) > 0 ||
    toNonNegNumber(obj.cachedInputTokens) > 0 ||
    toNonNegNumber(obj.cacheCreationTokens) > 0 ||
    toNonNegNumber(obj.outputTokens) > 0 ||
    toNonNegNumber(obj.reasoningTokens) > 0 ||
    toNonNegNumber(obj.reasoningOutputTokens) > 0 ||
    toNonNegNumber(obj.usedTokens) > 0
  );
}

/**
 * Extract normalized token usage from a provider turn payload.
 * Prefers turnTokenUsage when available; falls back to tokenUsage (covers live running turns).
 */
function extractTurnTokens(ptPayload) {
  const ttu = ptPayload?.turnTokenUsage;
  const tu = ptPayload?.tokenUsage;

  let source = 'unavailable';
  let raw = null;
  let usageStatus = ttu?.usageStatus || 'none';

  if (ttu && ttu.usageStatus !== 'unavailable' && hasAnyTokenUsage(ttu)) {
    source = 'turnTokenUsage';
    raw = ttu;
  } else if (tu && hasAnyTokenUsage(tu)) {
    source = 'tokenUsage';
    raw = tu;
  }

  if (!raw) {
    return {
      usageSource: 'unavailable',
      usageStatus,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      uncachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      usedTokens: 0,
      maxTokens: tu ? toNonNegNumber(tu.maxTokens) || null : null,
      tokenUpdatedAt: tu?.updatedAt || null,
      cacheHitRate: null,
    };
  }

  const rawInput = toNonNegNumber(raw.inputTokens);
  const cachedInputTokens = toNonNegNumber(raw.cachedInputTokens);
  const cacheCreationTokens = toNonNegNumber(raw.cacheCreationTokens);
  // T3 Code turnTokenUsage.inputTokens already includes cachedInputTokens; Math.max prevents double counting.
  const inputTokens = Math.max(rawInput, cachedInputTokens + cacheCreationTokens);
  const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens - cacheCreationTokens);

  const rawOutput = toNonNegNumber(raw.outputTokens);
  const reasoningTokens = toNonNegNumber(
    raw.reasoningTokens !== undefined ? raw.reasoningTokens : raw.reasoningOutputTokens,
  );
  // Output tokens in T3 Code turnTokenUsage already include reasoning tokens when reported together.
  const outputTokens = Math.max(rawOutput, reasoningTokens);

  const usedTokens = toNonNegNumber(tu?.usedTokens);
  const maxTokens = tu && Number.isFinite(Number(tu.maxTokens)) && Number(tu.maxTokens) > 0
    ? Number(tu.maxTokens)
    : null;

  return {
    usageSource: source,
    usageStatus,
    inputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    uncachedInputTokens,
    outputTokens,
    reasoningTokens,
    usedTokens,
    maxTokens,
    tokenUpdatedAt: tu?.updatedAt || null,
    cacheHitRate: inputTokens > 0 ? cachedInputTokens / inputTokens : null,
  };
}

/**
 * Find and parse the highest-version usage-scan-cache-v*.json file in dataDir.
 * Provides long-term historical cache hit rate and token volume across provider transcripts.
 */
export function readUsageScanCache(overrideDir) {
  const dataDir = resolveDataDir(overrideDir);
  let entries;
  try {
    entries = fs.readdirSync(dataDir);
  } catch {
    return null;
  }

  let best = null;
  for (const name of entries) {
    const match = /^usage-scan-cache-v(\d+)\.json$/.exec(name);
    if (!match) continue;
    const version = Number(match[1]);
    if (!best || version > best.version) {
      best = { name, version };
    }
  }
  if (!best) return null;

  const filePath = path.join(dataDir, best.name);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }

  const modelsList = Array.isArray(data?.models) ? data.models : [];
  const filesMap = data?.files && typeof data.files === 'object' ? data.files : {};

  const byProviderMap = new Map();
  const byModelMap = new Map();

  let totalRequests = 0;
  let uncachedInputTokens = 0;
  let cachedInputTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let earliestMs = null;
  let latestMs = null;

  const getBucket = (map, key, extra = {}) => {
    let b = map.get(key);
    if (!b) {
      b = {
        ...extra,
        requests: 0,
        uncachedInputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        totalInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
      };
      map.set(key, b);
    }
    return b;
  };

  for (const fileEntry of Object.values(filesMap)) {
    if (!fileEntry || typeof fileEntry !== 'object') continue;
    const provider = fileEntry.p || 'unknown';
    const fallbackModel = fileEntry.cs?.model || 'unknown';
    const rows = Array.isArray(fileEntry.r) ? fileEntry.r : [];

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const tsMs = parseTimestampMs(row[0]);
      if (tsMs !== null) {
        if (earliestMs === null || tsMs < earliestMs) earliestMs = tsMs;
        if (latestMs === null || tsMs > latestMs) latestMs = tsMs;
      }

      const modelIdx = Number(row[1]);
      const model =
        Number.isInteger(modelIdx) && modelIdx >= 0 && modelIdx < modelsList.length && modelsList[modelIdx]
          ? modelsList[modelIdx]
          : fallbackModel;

      const uIn = toNonNegNumber(row[3]);
      const cIn = toNonNegNumber(row[4]);
      const cWr = toNonNegNumber(row[5]);
      const out = toNonNegNumber(row[6]);
      const reas = toNonNegNumber(row[7]);
      const totIn = uIn + cIn + cWr;

      totalRequests += 1;
      uncachedInputTokens += uIn;
      cachedInputTokens += cIn;
      cacheWriteTokens += cWr;
      outputTokens += out;
      reasoningTokens += reas;

      const pb = getBucket(byProviderMap, provider, { provider });
      pb.requests += 1;
      pb.uncachedInputTokens += uIn;
      pb.cachedInputTokens += cIn;
      pb.cacheWriteTokens += cWr;
      pb.totalInputTokens += totIn;
      pb.outputTokens += out;
      pb.reasoningTokens += reas;

      const modelKey = `${provider}\0${model}`;
      const mb = getBucket(byModelMap, modelKey, { provider, model });
      mb.requests += 1;
      mb.uncachedInputTokens += uIn;
      mb.cachedInputTokens += cIn;
      mb.cacheWriteTokens += cWr;
      mb.totalInputTokens += totIn;
      mb.outputTokens += out;
      mb.reasoningTokens += reas;
    }
  }

  const totalInputTokens = uncachedInputTokens + cachedInputTokens + cacheWriteTokens;
  const finalizeBucket = (b) => ({
    ...b,
    cacheHitRate: b.totalInputTokens > 0 ? b.cachedInputTokens / b.totalInputTokens : null,
  });

  return {
    file: best.name,
    filePath,
    version: best.version,
    filesCount: Object.keys(filesMap).length,
    totalRequests,
    uncachedInputTokens,
    cachedInputTokens,
    cacheWriteTokens,
    totalInputTokens,
    outputTokens,
    reasoningTokens,
    cacheHitRate: totalInputTokens > 0 ? cachedInputTokens / totalInputTokens : null,
    earliestAt: earliestMs !== null ? new Date(earliestMs).toISOString() : null,
    latestAt: latestMs !== null ? new Date(latestMs).toISOString() : null,
    note: 'Historical usage scan cache records per-request token & cache counts without request start timestamps, so tok/s speed is not included.',
    byProvider: [...byProviderMap.values()]
      .map(finalizeBucket)
      .sort((a, b) => b.totalInputTokens - a.totalInputTokens),
    byModel: [...byModelMap.values()]
      .map(finalizeBucket)
      .sort((a, b) => b.totalInputTokens - a.totalInputTokens),
  };
}

function createAccumulator(meta) {
  return {
    ...meta,
    totalTurns: 0,
    measuredTurns: 0,
    unavailableTurns: 0,
    runningTurns: 0,
    totalInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    uncachedInputTokens: 0,
    totalOutputTokens: 0,
    reasoningTokens: 0,
    speedMeasuredOutputTokens: 0,
    activeSeconds: 0,
    wallSeconds: 0,
    waitSeconds: 0,
    activeSpeedSamples: [],
  };
}

function addTurnToAccumulator(acc, turn) {
  acc.totalTurns += 1;
  if (turn.status === 'running') {
    acc.runningTurns += 1;
    return;
  }
  if (turn.usageSource === 'unavailable') {
    acc.unavailableTurns += 1;
    return;
  }

  acc.totalInputTokens += turn.inputTokens;
  acc.cachedInputTokens += turn.cachedInputTokens;
  acc.cacheCreationTokens += turn.cacheCreationTokens;
  acc.uncachedInputTokens += turn.uncachedInputTokens;
  acc.totalOutputTokens += turn.outputTokens;
  acc.reasoningTokens += turn.reasoningTokens;

  if (turn.isSpeedMeasured) {
    acc.measuredTurns += 1;
    acc.speedMeasuredOutputTokens += turn.outputTokens;
    acc.activeSeconds += turn.activeSeconds;
    acc.wallSeconds += turn.totalSeconds;
    acc.waitSeconds += turn.waitSeconds;
    acc.activeSpeedSamples.push(turn.activeTokPerSec);
  }
}

function finalizeAccumulator(acc) {
  const sorted = [...acc.activeSpeedSamples].sort((a, b) => a - b);
  const { activeSpeedSamples: _samples, speedMeasuredOutputTokens, ...rest } = acc;
  return {
    ...rest,
    weightedActiveTokPerSec:
      acc.activeSeconds > 0 ? speedMeasuredOutputTokens / acc.activeSeconds : null,
    weightedE2eTokPerSec:
      acc.wallSeconds > 0 ? speedMeasuredOutputTokens / acc.wallSeconds : null,
    medianActiveTokPerSec: percentileSorted(sorted, 0.5),
    p90ActiveTokPerSec: percentileSorted(sorted, 0.9),
    weightedCacheHitRate:
      acc.totalInputTokens > 0 ? acc.cachedInputTokens / acc.totalInputTokens : null,
  };
}

function matchesFilters(turn, filters) {
  if (filters.sinceMs !== null) {
    const refMs = turn.startedAtMs ?? turn.completedAtMs;
    if (refMs === null || refMs < filters.sinceMs) return false;
  }
  if (filters.provider && turn.provider !== filters.provider) return false;
  if (filters.model && turn.model !== filters.model) return false;
  if (filters.projectId && turn.projectId !== filters.projectId) return false;
  if (filters.threadId && turn.threadId !== filters.threadId) return false;
  if (filters.query) {
    const q = filters.query.toLowerCase();
    const haystack = `${turn.threadTitle} ${turn.projectTitle} ${turn.model} ${turn.provider}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

/**
 * Query T3 Code statev2.sqlite (strictly read-only, opened & closed per call)
 * and compute token generation speed & prompt cache hit rate metrics.
 */
export function getStats(options = {}) {
  const dataDir = resolveDataDir(options.dataDir);
  const dbPath = path.join(dataDir, 'statev2.sqlite');
  const range = options.range && typeof options.range === 'string' ? options.range : 'all';
  const sinceIso = options.sinceIso || null;
  const providerFilter = options.provider || null;
  const modelFilter = options.model || null;
  const projectIdFilter = options.projectId || null;
  const threadIdFilter = options.threadId || null;
  const queryFilter = options.query ? String(options.query).trim() : null;
  const limit =
    Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(1000, Math.floor(Number(options.limit)))
      : 100;
  const includeUsageCache = options.includeUsageCache !== false;

  const nowMs = Date.now();
  let sinceMs = null;
  if (sinceIso) {
    sinceMs = parseTimestampMs(sinceIso);
  } else if (RANGE_MS[range]) {
    sinceMs = nowMs - RANGE_MS[range];
  }

  const dbExists = fs.existsSync(dbPath);
  const usageCache = includeUsageCache ? readUsageScanCache(dataDir) : null;

  const emptySummary = finalizeAccumulator(createAccumulator({}));
  if (!dbExists) {
    return {
      generatedAt: new Date(nowMs).toISOString(),
      dataDir,
      dbPath,
      dbExists: false,
      filters: {
        range,
        sinceIso,
        provider: providerFilter,
        model: modelFilter,
        projectId: projectIdFilter,
        threadId: threadIdFilter,
        query: queryFilter,
        limit,
      },
      summary: emptySummary,
      liveRuns: [],
      byModel: [],
      byProvider: [],
      byThread: [],
      byProject: [],
      timeseries: [],
      turns: [],
      filterOptions: { providers: [], models: [], projects: [], threads: [] },
      usageCache,
    };
  }

  let db;
  let turnRows = [];
  let waitItemRows = [];

  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 3000;');
    } catch {
      // Ignore if SQLite environment disallows pragma on read-only handles
    }

    turnRows = db
      .prepare(
        `
        SELECT
          pt.provider_turn_id,
          pt.thread_id,
          pt.provider_thread_id,
          pt.run_attempt_id,
          pt.ordinal AS turn_ordinal,
          pt.status AS turn_status,
          pt.started_at,
          pt.completed_at,
          pt.payload_json AS pt_payload_json,
          r.run_id,
          r.provider AS run_provider,
          r.payload_json AS run_payload_json,
          t.title AS thread_title,
          t.project_id,
          t.default_provider,
          t.payload_json AS thread_payload_json,
          p.title AS project_title
        FROM orchestration_v2_projection_provider_turns pt
        LEFT JOIN orchestration_v2_projection_run_attempts ra ON pt.run_attempt_id = ra.attempt_id
        LEFT JOIN orchestration_v2_projection_runs r ON ra.run_id = r.run_id
        LEFT JOIN orchestration_v2_projection_threads t ON pt.thread_id = t.thread_id
        LEFT JOIN projection_projects p ON t.project_id = p.project_id
        ORDER BY COALESCE(pt.started_at, pt.completed_at) ASC, pt.ordinal ASC
        `,
      )
      .all();

    waitItemRows = db
      .prepare(
        `
        SELECT provider_turn_id, type, payload_json
        FROM orchestration_v2_projection_turn_items
        WHERE provider_turn_id IS NOT NULL
          AND type IN ('command_execution', 'dynamic_tool', 'web_search', 'file_search', 'file_change', 'user_input_request')
        `,
      )
      .all();
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  // Group non-model wait intervals by provider_turn_id
  const waitMap = new Map();
  for (const item of waitItemRows) {
    if (!WAIT_ITEM_TYPES.has(item.type)) continue;
    const payload = safeJsonParse(item.payload_json);
    if (!payload) continue;
    const startMs = parseTimestampMs(payload.startedAt);
    const endMs = parseTimestampMs(payload.completedAt);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    let list = waitMap.get(item.provider_turn_id);
    if (!list) {
      list = [];
      waitMap.set(item.provider_turn_id, list);
    }
    list.push([startMs, endMs]);
  }

  // Compute normalized records for all turns and collect global filterOptions
  const providersSet = new Set();
  const modelsSet = new Set();
  const projectsMap = new Map();
  const threadsMap = new Map();

  const allTurns = [];
  for (const row of turnRows) {
    const ptPayload = safeJsonParse(row.pt_payload_json) || {};
    const runPayload = safeJsonParse(row.run_payload_json) || {};
    const threadPayload = safeJsonParse(row.thread_payload_json) || {};

    const provider =
      row.run_provider ||
      ptPayload.nativeTurnRef?.driver ||
      row.default_provider ||
      'unknown';

    const model =
      ptPayload.model ||
      (Array.isArray(ptPayload.turnTokenUsage?.models) ? ptPayload.turnTokenUsage.models[0] : null) ||
      runPayload.modelSelection?.model ||
      threadPayload.modelSelection?.model ||
      'unknown';

    const threadId = row.thread_id;
    const threadTitle = row.thread_title || threadId || 'Untitled Thread';
    const projectId = row.project_id || 'unknown';
    const projectTitle = row.project_title || 'No Project';

    providersSet.add(provider);
    modelsSet.add(model);
    if (!projectsMap.has(projectId)) {
      projectsMap.set(projectId, { projectId, projectTitle });
    }
    if (!threadsMap.has(threadId)) {
      threadsMap.set(threadId, { threadId, threadTitle, projectId, projectTitle });
    }

    const tokens = extractTurnTokens(ptPayload);
    const isRunning = row.turn_status === 'running';
    const startedAtMs = parseTimestampMs(row.started_at);
    const completedAtMs = parseTimestampMs(row.completed_at);
    const tokenUpdatedMs = parseTimestampMs(tokens.tokenUpdatedAt);

    let effectiveEndMs = completedAtMs;
    if (isRunning) {
      effectiveEndMs = Math.max(nowMs, tokenUpdatedMs ?? 0, startedAtMs ?? 0);
    }

    let totalSeconds = 0;
    let waitSeconds = 0;
    let activeSeconds = 0;

    if (startedAtMs !== null && effectiveEndMs !== null && effectiveEndMs > startedAtMs) {
      const totalMs = effectiveEndMs - startedAtMs;
      const rawIntervals = waitMap.get(row.provider_turn_id) || [];
      const clamped = [];
      for (const [s, e] of rawIntervals) {
        const cs = Math.max(s, startedAtMs);
        const ce = Math.min(e, effectiveEndMs);
        if (ce > cs) clamped.push([cs, ce]);
      }
      const waitMs = mergeIntervals(clamped);
      const activeMs = Math.max(0, totalMs - waitMs);
      totalSeconds = totalMs / 1000;
      waitSeconds = waitMs / 1000;
      activeSeconds = activeMs / 1000;
    }

    // A running turn's tokenUsage can describe only its latest model request.
    // Its output count cannot be divided by the duration of the whole turn.
    const hasTimedOutput = tokens.outputTokens > 0 && (!isRunning || tokens.usageSource === 'turnTokenUsage');
    const e2eTokPerSec =
      hasTimedOutput && totalSeconds >= 0.05 ? tokens.outputTokens / totalSeconds : null;
    const activeTokPerSec =
      hasTimedOutput && activeSeconds >= 0.05 ? tokens.outputTokens / activeSeconds : null;

    const isSpeedMeasured =
      !isRunning &&
      tokens.usageSource !== 'unavailable' &&
      tokens.outputTokens > 0 &&
      activeSeconds >= 0.05 &&
      totalSeconds >= 0.05;

    allTurns.push({
      providerTurnId: row.provider_turn_id,
      runId: row.run_id || null,
      threadId,
      threadTitle,
      projectId,
      projectTitle,
      provider,
      model,
      ordinal: row.turn_ordinal,
      status: row.turn_status,
      startedAt: row.started_at || null,
      completedAt: row.completed_at || null,
      startedAtMs,
      completedAtMs,
      totalSeconds,
      waitSeconds,
      activeSeconds,
      waitItemsCount: (waitMap.get(row.provider_turn_id) || []).length,
      ...tokens,
      e2eTokPerSec,
      activeTokPerSec,
      isSpeedMeasured,
    });
  }

  const filterSpec = {
    sinceMs,
    provider: providerFilter,
    model: modelFilter,
    projectId: projectIdFilter,
    threadId: threadIdFilter,
    query: queryFilter,
  };

  const filteredTurns = allTurns.filter((t) => matchesFilters(t, filterSpec));

  const summaryAcc = createAccumulator({});
  const byModelMap = new Map();
  const byProviderMap = new Map();
  const byThreadMap = new Map();
  const byProjectMap = new Map();
  const liveRuns = [];
  const timeseries = [];

  for (const turn of filteredTurns) {
    addTurnToAccumulator(summaryAcc, turn);

    const modelKey = `${turn.provider}\0${turn.model}`;
    if (!byModelMap.has(modelKey)) {
      byModelMap.set(modelKey, createAccumulator({ provider: turn.provider, model: turn.model }));
    }
    addTurnToAccumulator(byModelMap.get(modelKey), turn);

    if (!byProviderMap.has(turn.provider)) {
      byProviderMap.set(turn.provider, createAccumulator({ provider: turn.provider }));
    }
    addTurnToAccumulator(byProviderMap.get(turn.provider), turn);

    if (!byThreadMap.has(turn.threadId)) {
      byThreadMap.set(
        turn.threadId,
        createAccumulator({
          threadId: turn.threadId,
          threadTitle: turn.threadTitle,
          projectId: turn.projectId,
          projectTitle: turn.projectTitle,
          lastActivityAt: turn.startedAt || turn.completedAt,
          modelsUsed: new Set(),
          providersUsed: new Set(),
        }),
      );
    }
    const threadAcc = byThreadMap.get(turn.threadId);
    addTurnToAccumulator(threadAcc, turn);
    threadAcc.modelsUsed.add(turn.model);
    threadAcc.providersUsed.add(turn.provider);
    if ((turn.startedAt || '') > (threadAcc.lastActivityAt || '')) {
      threadAcc.lastActivityAt = turn.startedAt || turn.completedAt;
    }

    if (!byProjectMap.has(turn.projectId)) {
      byProjectMap.set(
        turn.projectId,
        createAccumulator({ projectId: turn.projectId, projectTitle: turn.projectTitle }),
      );
    }
    addTurnToAccumulator(byProjectMap.get(turn.projectId), turn);

    if (turn.status === 'running') {
      liveRuns.push({
        providerTurnId: turn.providerTurnId,
        threadId: turn.threadId,
        threadTitle: turn.threadTitle,
        projectId: turn.projectId,
        projectTitle: turn.projectTitle,
        provider: turn.provider,
        model: turn.model,
        startedAt: turn.startedAt,
        elapsedSeconds: turn.totalSeconds,
        activeSeconds: turn.activeSeconds,
        waitSeconds: turn.waitSeconds,
        contextUsedTokens: turn.usedTokens,
        contextMaxTokens: turn.maxTokens,
        inputTokens: turn.inputTokens,
        cachedInputTokens: turn.cachedInputTokens,
        outputTokens: turn.outputTokens,
        cacheHitRate: turn.cacheHitRate,
        liveActiveTokPerSec: turn.activeTokPerSec,
        liveE2eTokPerSec: turn.e2eTokPerSec,
      });
    } else if (turn.isSpeedMeasured) {
      timeseries.push({
        providerTurnId: turn.providerTurnId,
        startedAt: turn.startedAt || turn.completedAt,
        provider: turn.provider,
        model: turn.model,
        threadId: turn.threadId,
        threadTitle: turn.threadTitle,
        activeTokPerSec: turn.activeTokPerSec,
        e2eTokPerSec: turn.e2eTokPerSec,
        cacheHitRate: turn.cacheHitRate,
        outputTokens: turn.outputTokens,
        totalInputTokens: turn.inputTokens,
        activeSeconds: turn.activeSeconds,
        totalSeconds: turn.totalSeconds,
      });
    }
  }

  const byModel = [...byModelMap.values()]
    .map(finalizeAccumulator)
    .sort((a, b) => b.totalOutputTokens - a.totalOutputTokens || b.totalTurns - a.totalTurns);

  const byProvider = [...byProviderMap.values()]
    .map(finalizeAccumulator)
    .sort((a, b) => b.totalOutputTokens - a.totalOutputTokens || b.totalTurns - a.totalTurns);

  const byThread = [...byThreadMap.values()]
    .map((acc) => {
      const fin = finalizeAccumulator(acc);
      return {
        ...fin,
        modelsUsed: [...acc.modelsUsed],
        providersUsed: [...acc.providersUsed],
      };
    })
    .sort((a, b) => (b.lastActivityAt || '').localeCompare(a.lastActivityAt || ''));

  const byProject = [...byProjectMap.values()]
    .map(finalizeAccumulator)
    .sort((a, b) => b.totalOutputTokens - a.totalOutputTokens || b.totalTurns - a.totalTurns);

  const stripInternal = ({ startedAtMs: _s, completedAtMs: _c, ...rest }) => rest;
  const recentTurns = filteredTurns.slice(-limit).reverse().map(stripInternal);
  let windowTurns;
  if (typeof options.windowTitle === 'string') {
    const matches = [...threadsMap.values()].filter((thread) =>
      options.windowTitle === `${thread.projectTitle} / ${thread.threadTitle}`);
    windowTurns = matches.length === 1
      ? allTurns.filter((turn) => turn.threadId === matches[0].threadId)
      : [];
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    dataDir,
    dbPath,
    dbExists: true,
    filters: {
      range,
      sinceIso,
      provider: providerFilter,
      model: modelFilter,
      projectId: projectIdFilter,
      threadId: threadIdFilter,
      query: queryFilter,
      limit,
    },
    summary: finalizeAccumulator(summaryAcc),
    liveRuns,
    byModel,
    byProvider,
    byThread,
    byProject,
    timeseries: timeseries.slice(-200),
    turns: recentTurns,
    ...(windowTurns && { windowTurns }),
    filterOptions: {
      providers: [...providersSet].sort(),
      models: [...modelsSet].sort(),
      projects: [...projectsMap.values()].sort((a, b) =>
        a.projectTitle.localeCompare(b.projectTitle),
      ),
      threads: [...threadsMap.values()],
    },
    usageCache,
  };
}
