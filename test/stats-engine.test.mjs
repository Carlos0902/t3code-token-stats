import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DATA_DIR,
  getStats,
  mergeIntervals,
  readUsageScanCache,
  resolveDataDir,
} from '../src/stats-engine.mjs';
import { createDashboardServer } from '../src/server.mjs';

function createFixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't3-token-stats-test-'));
  const dbPath = path.join(dir, 'statev2.sqlite');
  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE projection_projects (
      project_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace_root TEXT NOT NULL,
      scripts_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      default_provider TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      active_provider_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      deleted_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_runs (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      provider TEXT NOT NULL,
      provider_thread_id TEXT,
      status TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_run_attempts (
      attempt_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      attempt_ordinal INTEGER NOT NULL,
      root_node_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_thread_id TEXT NOT NULL,
      provider_turn_id TEXT,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_provider_turns (
      provider_turn_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      provider_thread_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      run_attempt_id TEXT,
      ordinal INTEGER NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      provider_thread_id TEXT,
      provider_turn_id TEXT,
      parent_item_id TEXT,
      ordinal INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
  `);

  const now = Date.now();
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();

  db.prepare(
    `INSERT INTO projection_projects (project_id, title, workspace_root, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
  ).run('proj-1', 'Alpha App', '/tmp/alpha', iso(-10 * 86400_000), iso(0));

  db.prepare(
    `INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'thread-1',
    'proj-1',
    'Optimize Cache & Speed',
    'codex',
    'full-access',
    'default',
    iso(-5 * 86400_000),
    iso(0),
    JSON.stringify({ modelSelection: { model: 'gpt-6.2-astra' } }),
  );

  db.prepare(
    `INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'thread-2',
    'proj-1',
    'Claude Refactor',
    'claude',
    'full-access',
    'default',
    iso(-60_000),
    iso(0),
    JSON.stringify({ modelSelection: { model: 'claude-sonnet-4-5' } }),
  );

  const insertRun = db.prepare(
    `INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertAttempt = db.prepare(
    `INSERT INTO orchestration_v2_projection_run_attempts (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider, provider_thread_id, status, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertTurn = db.prepare(
    `INSERT INTO orchestration_v2_projection_provider_turns (provider_turn_id, thread_id, provider_thread_id, node_id, run_attempt_id, ordinal, status, started_at, completed_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertItem = db.prepare(
    `INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id, ordinal, type, status, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  // Turn 1: old (3 days ago), 100s wall, 50s merged parallel wait => 50s active, 1000 out => 20 tok/s active, 10 tok/s E2E, 80% cache hit
  const t1Start = now - 3 * 86400_000;
  const t1End = t1Start + 100_000;
  insertRun.run(
    'run-1',
    'thread-1',
    1,
    'codex',
    'completed',
    new Date(t1Start).toISOString(),
    new Date(t1End).toISOString(),
    JSON.stringify({ modelSelection: { model: 'gpt-6.2-astra' } }),
  );
  insertAttempt.run('att-1', 'thread-1', 'run-1', 1, 'n1', 'codex', 'pt-t1', 'completed', '{}');
  insertTurn.run(
    'turn-1',
    'thread-1',
    'pt-t1',
    'n1',
    'att-1',
    1,
    'completed',
    new Date(t1Start).toISOString(),
    new Date(t1End).toISOString(),
    JSON.stringify({
      turnTokenUsage: {
        usageStatus: 'complete',
        inputTokens: 20000,
        cachedInputTokens: 16000,
        cacheCreationTokens: 0,
        outputTokens: 1000,
        reasoningTokens: 200,
        models: ['gpt-6.2-astra'],
      },
    }),
  );
  insertItem.run(
    'item-1',
    'thread-1',
    'run-1',
    'n1',
    'pt-t1',
    'turn-1',
    1,
    'command_execution',
    'completed',
    new Date(t1Start + 40_000).toISOString(),
    JSON.stringify({
      startedAt: new Date(t1Start + 10_000).toISOString(),
      completedAt: new Date(t1Start + 40_000).toISOString(),
    }),
  );
  insertItem.run(
    'item-2',
    'thread-1',
    'run-1',
    'n1',
    'pt-t1',
    'turn-1',
    2,
    'dynamic_tool',
    'completed',
    new Date(t1Start + 60_000).toISOString(),
    JSON.stringify({
      startedAt: new Date(t1Start + 30_000).toISOString(),
      completedAt: new Date(t1Start + 60_000).toISOString(),
    }),
  );

  // Turn 2: recent (20s ago), Claude style with cacheCreationTokens, 10s wall, 0 wait, 400 out => 40 tok/s, 75% hit
  const t2Start = now - 20_000;
  const t2End = now - 10_000;
  insertRun.run(
    'run-2',
    'thread-2',
    1,
    'claude',
    'completed',
    new Date(t2Start).toISOString(),
    new Date(t2End).toISOString(),
    JSON.stringify({ modelSelection: { model: 'claude-sonnet-4-5' } }),
  );
  insertAttempt.run('att-2', 'thread-2', 'run-2', 1, 'n2', 'claude', 'pt-t2', 'completed', '{}');
  insertTurn.run(
    'turn-2',
    'thread-2',
    'pt-t2',
    'n2',
    'att-2',
    1,
    'completed',
    new Date(t2Start).toISOString(),
    new Date(t2End).toISOString(),
    JSON.stringify({
      model: 'claude-sonnet-4-5',
      turnTokenUsage: {
        usageStatus: 'complete',
        inputTokens: 1000,
        cachedInputTokens: 1500,
        cacheCreationTokens: 500,
        outputTokens: 400,
        reasoningTokens: 0,
      },
    }),
  );

  // Turn 3: running turn (should appear in liveRuns, not measuredTurns)
  const t3Start = now - 8_000;
  insertRun.run(
    'run-3',
    'thread-1',
    2,
    'codex',
    'running',
    new Date(t3Start).toISOString(),
    null,
    JSON.stringify({ modelSelection: { model: 'gpt-6.2-astra' } }),
  );
  insertAttempt.run('att-3', 'thread-1', 'run-3', 1, 'n3', 'codex', 'pt-t1', 'running', '{}');
  insertTurn.run(
    'turn-3',
    'thread-1',
    'pt-t1',
    'n3',
    'att-3',
    2,
    'running',
    new Date(t3Start).toISOString(),
    null,
    JSON.stringify({
      tokenUsage: {
        usedTokens: 50000,
        maxTokens: 200000,
        inputTokens: 10000,
        cachedInputTokens: 9000,
        outputTokens: 200,
        updatedAt: new Date(now - 500).toISOString(),
      },
    }),
  );

  // Turn 4: unavailable usage turn
  const t4Start = now - 5_000;
  const t4End = now - 2_000;
  insertRun.run(
    'run-4',
    'thread-1',
    3,
    'antigravity',
    'completed',
    new Date(t4Start).toISOString(),
    new Date(t4End).toISOString(),
    JSON.stringify({ modelSelection: { model: 'gemini-pro' } }),
  );
  insertAttempt.run('att-4', 'thread-1', 'run-4', 1, 'n4', 'antigravity', 'pt-a', 'completed', '{}');
  insertTurn.run(
    'turn-4',
    'thread-1',
    'pt-a',
    'n4',
    'att-4',
    3,
    'completed',
    new Date(t4Start).toISOString(),
    new Date(t4End).toISOString(),
    JSON.stringify({
      model: 'gemini-pro',
      turnTokenUsage: { usageStatus: 'unavailable' },
    }),
  );

  db.close();

  // Also create a sample usage-scan-cache-v18.json
  fs.writeFileSync(
    path.join(dir, 'usage-scan-cache-v18.json'),
    JSON.stringify({
      version: 18,
      models: ['gpt-6.2-astra'],
      files: {
        '/tmp/sample.jsonl': {
          p: 'codex',
          cs: { model: 'gpt-6.2-astra' },
          r: [
            [now - 10000, 0, 0, 1000, 9000, 0, 250, 50],
            [now - 5000, 0, 0, 500, 9500, 0, 150, 0],
          ],
        },
      },
    }),
  );

  return dir;
}

test('mergeIntervals handles disjoint, overlapping, nested, and invalid intervals', () => {
  assert.equal(mergeIntervals([]), 0);
  assert.equal(mergeIntervals(null), 0);
  assert.equal(mergeIntervals([[100, 50], [100, 100]]), 0);
  assert.equal(
    mergeIntervals([
      [100, 200],
      [300, 450],
    ]),
    250,
  );
  assert.equal(
    mergeIntervals([
      [10, 40],
      [30, 60],
      [15, 25],
    ]),
    50,
  );
});

test('getStats computes active vs E2E speed, cache hit rate, liveRuns, and filters on SQLite fixture', () => {
  const dir = createFixtureDir();
  try {
    const stats = getStats({ dataDir: dir, range: 'all' });
    assert.equal(stats.dbExists, true);
    assert.equal(stats.summary.totalTurns, 4);
    assert.equal(stats.summary.measuredTurns, 2);
    assert.equal(stats.summary.runningTurns, 1);
    assert.equal(stats.summary.unavailableTurns, 1);

    // Total output = 1000 + 400 = 1400; activeSeconds = 50 + 10 = 60 => 23.333 tok/s
    assert.ok(Math.abs(stats.summary.activeSeconds - 60) < 1e-6);
    assert.ok(Math.abs(stats.summary.waitSeconds - 50) < 1e-6);
    assert.ok(Math.abs(stats.summary.wallSeconds - 110) < 1e-6);
    assert.ok(Math.abs(stats.summary.weightedActiveTokPerSec - 1400 / 60) < 1e-6);
    assert.ok(Math.abs(stats.summary.weightedE2eTokPerSec - 1400 / 110) < 1e-6);
    // Median of [20, 40] = 30
    assert.ok(Math.abs(stats.summary.medianActiveTokPerSec - 30) < 1e-6);

    // Total input = 20000 + max(1000, 1500+500) = 22000; cached = 17500 => 17500/22000
    assert.equal(stats.summary.totalInputTokens, 22000);
    assert.equal(stats.summary.cachedInputTokens, 17500);
    assert.equal(stats.summary.cacheCreationTokens, 500);
    assert.ok(Math.abs(stats.summary.weightedCacheHitRate - 17500 / 22000) < 1e-6);

    assert.equal(stats.liveRuns.length, 1);
    assert.equal(stats.liveRuns[0].contextUsedTokens, 50000);
    assert.equal(stats.liveRuns[0].liveActiveTokPerSec, null);
    assert.equal(stats.liveRuns[0].liveE2eTokPerSec, null);
    assert.equal(stats.liveRuns[0].contextMaxTokens, 200000);
    assert.ok(Math.abs(stats.liveRuns[0].cacheHitRate - 0.9) < 1e-6);

    // Range filter: 24h should exclude Turn 1 (3 days ago)
    const last24h = getStats({ dataDir: dir, range: '24h' });
    assert.equal(last24h.summary.measuredTurns, 1);
    assert.ok(Math.abs(last24h.summary.weightedActiveTokPerSec - 40) < 1e-6);

    // Provider filter: codex
    const codexOnly = getStats({ dataDir: dir, provider: 'codex' });
    assert.equal(codexOnly.summary.measuredTurns, 1);
    assert.ok(Math.abs(codexOnly.summary.weightedActiveTokPerSec - 20) < 1e-6);

    // Usage cache check
    const uc = readUsageScanCache(dir);
    assert.ok(uc);
    assert.equal(uc.totalRequests, 2);
    assert.equal(uc.totalInputTokens, 20000);
    assert.equal(uc.cachedInputTokens, 18500);
    assert.ok(Math.abs(uc.cacheHitRate - 18500 / 20000) < 1e-6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('read-only smoke test on live ~/.t3/userdata if present', () => {
  if (!fs.existsSync(path.join(DEFAULT_DATA_DIR, 'statev2.sqlite'))) {
    return;
  }
  const stats = getStats({ range: 'all' });
  assert.equal(stats.dbExists, true);
  assert.ok(stats.summary.totalTurns >= 0);
  if (stats.summary.weightedCacheHitRate !== null) {
    assert.ok(stats.summary.weightedCacheHitRate >= 0 && stats.summary.weightedCacheHitRate <= 1);
  }
  if (stats.summary.waitSeconds > 0 && stats.summary.weightedActiveTokPerSec !== null) {
    assert.ok(stats.summary.weightedActiveTokPerSec >= stats.summary.weightedE2eTokPerSec);
  }
});

test('dashboard HTTP server serves HTML, health, stats JSON, and SSE events', async () => {
  const dir = createFixtureDir();
  const srv = createDashboardServer({ port: 0, host: '127.0.0.1', dataDir: dir });
  try {
    const { url } = await srv.listen();

    const htmlRes = await fetch(`${url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('T3 Code Token'));

    const healthRes = await fetch(`${url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.dbExists, true);

    const statsRes = await fetch(`${url}/api/stats?range=all`);
    assert.equal(statsRes.status, 200);
    const statsJson = await statsRes.json();
    assert.equal(statsJson.summary.measuredTurns, 2);

    // Check SSE headers and abort cleanly
    await new Promise((resolve, reject) => {
      const req = http.get(`${url}/api/events`, (res) => {
        try {
          assert.equal(res.statusCode, 200);
          assert.ok((res.headers['content-type'] || '').includes('text/event-stream'));
          req.destroy();
          resolve();
        } catch (err) {
          req.destroy();
          reject(err);
        }
      });
      req.on('error', (err) => {
        // Ignore ECONNRESET after manual destroy
        if (err && err.code === 'ECONNRESET') resolve();
        else reject(err);
      });
    });
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP stdio server responds to initialize, tools/list, and tools/call', async () => {
  const dir = createFixtureDir();
  try {
    const mcpPath = path.resolve(import.meta.dirname, '..', 'src', 'mcp.mjs');
    const child = spawn(process.execPath, [mcpPath], {
      env: { ...process.env, T3_DATA_DIR: dir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses = [];
    let buffer = '';
    const waiters = new Map();

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        responses.push(msg);
        if (msg.id !== undefined && waiters.has(msg.id)) {
          waiters.get(msg.id)(msg);
          waiters.delete(msg.id);
        }
      }
    });

    const waitForId = (id) =>
      new Promise((resolve, reject) => {
        const existing = responses.find((r) => r.id === id);
        if (existing) return resolve(existing);
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for id=${id}`)), 5000);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });

    const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    const initRes = await waitForId(1);
    assert.equal(initRes.result.serverInfo.name, 't3code-token-stats');

    send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const listRes = await waitForId(2);
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'get_token_stats_overview',
      'get_thread_token_stats',
      'get_recent_turns',
      'get_historical_cache_stats',
    ]);

    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'get_token_stats_overview', arguments: { range: 'all' } },
    });
    const overviewRes = await waitForId(3);
    assert.ok(!overviewRes.result.isError);
    assert.ok(overviewRes.result.content[0].text.includes('23.3 tok/s'));

    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_historical_cache_stats', arguments: {} },
    });
    const histRes = await waitForId(4);
    assert.ok(!histRes.result.isError);
    assert.ok(histRes.result.content[0].text.includes('92.5%'));

    child.stdin.end();
    await new Promise((resolve) => child.once('exit', resolve));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Swift T3TokenHUD --dump-json matches Node stats-engine on fixture and live userdata', async (t) => {
  const hudBin = path.resolve(
    import.meta.dirname,
    '..',
    'dist',
    'T3 Token HUD.app',
    'Contents',
    'MacOS',
    'T3TokenHUD',
  );
  if (process.platform !== 'darwin' || !fs.existsSync(hudBin)) {
    t.skip('macOS T3TokenHUD binary not built; run npm run hud:build on macOS to enable parity test');
    return;
  }

  const runDump = (args) =>
    new Promise((resolve, reject) => {
      const child = spawn(hudBin, ['--dump-json', ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => {
        out += c.toString('utf8');
      });
      child.stderr.on('data', (c) => {
        err += c.toString('utf8');
      });
      child.once('exit', (code) => {
        if (code !== 0) {
          reject(new Error(`T3TokenHUD exited with ${code}: ${err}`));
        } else {
          resolve(JSON.parse(out));
        }
      });
    });

  const dir = createFixtureDir();
  try {
    const nodeStats = getStats({ dataDir: dir, range: 'all' });
    const swiftStats = await runDump(['--data-dir', dir, '--range', 'all']);

    assert.equal(swiftStats.summary.totalTurns, nodeStats.summary.totalTurns);
    assert.equal(swiftStats.summary.measuredTurns, nodeStats.summary.measuredTurns);
    assert.equal(swiftStats.summary.runningTurns, nodeStats.summary.runningTurns);
    assert.equal(swiftStats.summary.unavailableTurns, nodeStats.summary.unavailableTurns);
    assert.ok(
      Math.abs(swiftStats.summary.weightedActiveTokPerSec - nodeStats.summary.weightedActiveTokPerSec) <
        1e-4,
    );
    assert.ok(
      Math.abs(swiftStats.summary.weightedE2eTokPerSec - nodeStats.summary.weightedE2eTokPerSec) <
        1e-4,
    );
    assert.ok(
      Math.abs(swiftStats.summary.medianActiveTokPerSec - nodeStats.summary.medianActiveTokPerSec) <
        1e-4,
    );
    assert.ok(
      Math.abs(swiftStats.summary.weightedCacheHitRate - nodeStats.summary.weightedCacheHitRate) <
        1e-4,
    );
    assert.equal(swiftStats.liveRuns.length, 1);
    assert.equal(swiftStats.liveRuns[0].contextUsedTokens, 50000);
    // Swift Codable omits nil optionals; Node serializes them as JSON null.
    assert.equal(swiftStats.liveRuns[0].liveActiveTokPerSec ?? null, nodeStats.liveRuns[0].liveActiveTokPerSec);
    for (const title of ['Alpha App / Optimize Cache & Speed', 'Unknown window']) {
      const scoped = await runDump(['--data-dir', dir, '--window-title', title]);
      const expected = getStats({ dataDir: dir, windowTitle: title }).windowTurns;
      assert.deepEqual(scoped.recentTurns.map(t => t.providerTurnId),
        expected.reverse().slice(0, 12).map(t => t.providerTurnId));
      assert.equal(scoped.summary.measuredTurns, nodeStats.summary.measuredTurns);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  if (fs.existsSync(path.join(DEFAULT_DATA_DIR, 'statev2.sqlite'))) {
    const nodeLive = getStats({ range: 'all' });
    const swiftLive = await runDump(['--range', 'all']);
    assert.equal(swiftLive.summary.measuredTurns, nodeLive.summary.measuredTurns);
    if (nodeLive.summary.weightedCacheHitRate !== null) {
      assert.ok(
        Math.abs(swiftLive.summary.weightedCacheHitRate - nodeLive.summary.weightedCacheHitRate) <
          1e-3,
      );
    }
    if (nodeLive.summary.weightedActiveTokPerSec !== null) {
      assert.ok(
        Math.abs(
          swiftLive.summary.weightedActiveTokPerSec - nodeLive.summary.weightedActiveTokPerSec,
        ) < 1e-3,
      );
    }
  }
});

test('resolveDataDir honors override, T3_DATA_DIR, and T3CODE_HOME', () => {
  const prevData = process.env.T3_DATA_DIR;
  const prevHome = process.env.T3CODE_HOME;
  try {
    delete process.env.T3_DATA_DIR;
    process.env.T3CODE_HOME = '/tmp/custom-t3-home';
    assert.equal(resolveDataDir(), path.resolve('/tmp/custom-t3-home', 'userdata'));

    process.env.T3_DATA_DIR = '/tmp/explicit-data-dir';
    assert.equal(resolveDataDir(), path.resolve('/tmp/explicit-data-dir'));
    assert.equal(resolveDataDir('/tmp/arg-dir'), path.resolve('/tmp/arg-dir'));
  } finally {
    if (prevData === undefined) delete process.env.T3_DATA_DIR;
    else process.env.T3_DATA_DIR = prevData;
    if (prevHome === undefined) delete process.env.T3CODE_HOME;
    else process.env.T3CODE_HOME = prevHome;
  }
});

test('hud-bridge stdio JSON protocol handles ping, poll, idle changed:false, and clean EOF exit', async () => {
  const bridgePath = path.resolve(import.meta.dirname, '..', 'src', 'hud-bridge.mjs');
  const fixtureDir = createFixtureDir();
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 't3-bridge-empty-'));

  const runBridgeSession = async (dataDir, requests) => {
    const child = spawn(process.execPath, [bridgePath, '--data-dir', dataDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const lines = [];
    let buf = '';
    const waiters = [];

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split('\n');
      buf = parts.pop() || '';
      for (const p of parts) {
        if (!p.trim()) continue;
        lines.push(JSON.parse(p));
        if (waiters.length) {
          waiters.shift()(lines[lines.length - 1]);
        }
      }
    });

    const nextReply = () =>
      new Promise((resolve, reject) => {
        const idx = nextReplyIdx++;
        if (idx < lines.length) return resolve(lines[idx]);
        const t = setTimeout(() => reject(new Error('Timeout waiting for hud-bridge reply')), 5000);
        waiters.push((val) => {
          clearTimeout(t);
          resolve(val);
        });
      });

    let nextReplyIdx = 0;
    const replies = [];
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
      replies.push(await nextReply());
    }
    child.stdin.end();
    const exitCode = await new Promise((resolve) => child.once('exit', resolve));
    assert.equal(exitCode, 0);
    return replies;
  };

  try {
    const replies = await runBridgeSession(fixtureDir, [
      { cmd: 'ping' },
      { cmd: 'poll', range: 'all', force: false, includeExtraSummaries: true },
    ]);
    assert.equal(replies[0].ok, true);
    assert.equal(replies[1].changed, true);
    assert.equal(replies[1].payload.summary.measuredTurns, 2);
    assert.equal(replies[1].payload.liveRuns.length, 1);
    assert.ok(replies[1].payload.latestTurn);
    assert.ok(replies[1].payload.activeThread);
    assert.ok(replies[1].payload.summary24h);
    assert.ok(replies[1].payload.summaryAll);

    const idleReplies = await runBridgeSession(emptyDir, [
      { cmd: 'poll', range: 'all', force: false },
      { cmd: 'poll', range: 'all', force: false },
    ]);
    assert.equal(idleReplies[0].changed, true);
    assert.equal(idleReplies[0].payload.dbExists, false);
    assert.equal(idleReplies[1].changed, false);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test('Windows HUD scripts are strictly 7-bit ASCII, PowerShell 5.1 safe, and well-formed XAML', () => {
  const winDir = path.resolve(import.meta.dirname, '..', 'windows');
  for (const name of ['T3TokenHUD.ps1', 'install-startup.ps1', 'launch-hud.vbs']) {
    const filePath = path.join(winDir, name);
    assert.ok(fs.existsSync(filePath), `Missing ${filePath}`);
    const buf = fs.readFileSync(filePath);
    for (let i = 0; i < buf.length; i += 1) {
      assert.ok(buf[i] <= 0x7f, `Non-ASCII byte 0x${buf[i].toString(16)} at offset ${i} in ${name}`);
    }
  }

  const psText = fs.readFileSync(path.join(winDir, 'T3TokenHUD.ps1'), 'utf8');
  assert.ok(!psText.includes('-AsHashtable'), 'Must avoid PS7-only -AsHashtable');
  assert.ok(!/[^\w]\?\?[^\w]/.test(psText), 'Must avoid PS7-only ?? operator');
  assert.ok(!/\?\.[A-Za-z]/.test(psText), 'Must avoid PS7-only ?. operator');

  const xamlBlocks = [...psText.matchAll(/@"\s*\n(<Window[\s\S]*?<\/Window>)\s*\n"@/g)];
  assert.equal(xamlBlocks.length, 2, 'Expected capsule and popup XAML blocks');
  for (const match of xamlBlocks) {
    const xaml = match[1];
    assert.ok(!xaml.includes('x:Class'), 'XamlReader.Parse XAML must not contain x:Class');
    assert.ok(xaml.includes('xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"'));
  }
});
