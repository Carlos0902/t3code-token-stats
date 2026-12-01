import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDbFingerprint, getStats, resolveDataDir } from './stats-engine.mjs';
import { renderDashboardHtml } from './ui.mjs';

/**
 * Create the local Token Stats HTTP + SSE dashboard server.
 */
export function createDashboardServer(options = {}) {
  const host = options.host || process.env.HOST || '127.0.0.1';
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.PORT || 4318);
  const dataDir = resolveDataDir(options.dataDir);
  const startedAt = Date.now();
  const sseClients = new Set();

  let cachedFingerprint = getDbFingerprint(dataDir);

  const pollTimer = setInterval(() => {
    if (sseClients.size === 0) return;
    const nextFp = getDbFingerprint(dataDir);
    if (nextFp !== cachedFingerprint) {
      cachedFingerprint = nextFp;
      const payload = `event: update\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n\n`;
      for (const res of sseClients) {
        try {
          res.write(payload);
        } catch {
          sseClients.delete(res);
        }
      }
    }
  }, 1500);
  pollTimer.unref?.();

  const heartbeatTimer = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 20000);
  heartbeatTimer.unref?.();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(renderDashboardHtml());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const dbPath = path.join(dataDir, 'statev2.sqlite');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          dataDir,
          dbPath,
          dbExists: fs.existsSync(dbPath),
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        }),
      );
      return;
    }

    if (req.method === 'GET' && pathname === '/api/stats') {
      try {
        const sp = reqUrl.searchParams;
        const limitRaw = sp.get('limit');
        const stats = getStats({
          dataDir,
          range: sp.get('range') || 'all',
          sinceIso: sp.get('sinceIso') || undefined,
          provider: sp.get('provider') || undefined,
          model: sp.get('model') || undefined,
          projectId: sp.get('projectId') || undefined,
          threadId: sp.get('threadId') || undefined,
          query: sp.get('query') || undefined,
          limit: limitRaw ? Number(limitRaw) : 120,
          includeUsageCache: sp.get('includeUsageCache') !== 'false',
        });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(stats));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      sseClients.add(res);

      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.on('close', () => {
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // Ignore stream cleanup errors
      }
    }
    sseClients.clear();
  });

  return {
    server,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const addr = server.address();
          resolve({
            host,
            port: typeof addr === 'object' && addr ? addr.port : port,
            url: `http://${host}:${typeof addr === 'object' && addr ? addr.port : port}`,
          });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        for (const res of sseClients) {
          try {
            res.destroy();
          } catch {
            // Ignore
          }
        }
        sseClients.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const args = process.argv.slice(2);
  let port;
  let host;
  let dataDir;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port' && args[i + 1]) {
      port = Number(args[++i]);
    } else if (args[i] === '--host' && args[i + 1]) {
      host = args[++i];
    } else if (args[i] === '--data-dir' && args[i + 1]) {
      dataDir = args[++i];
    }
  }

  const instance = createDashboardServer({ port, host, dataDir });
  instance.listen().then(({ url }) => {
    console.log(`T3 Code Token Stats Dashboard listening on ${url}`);
  });

  const shutdown = () => {
    instance.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
