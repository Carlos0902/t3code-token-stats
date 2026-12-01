/**
 * Render the single-page T3 Code Token Speed & Cache Hit Rate dashboard HTML.
 * Zero external CDN dependencies so it works offline and inside T3 Code's Preview Panel.
 */
export function renderDashboardHtml() {
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>T3 Code Token Speed &amp; Cache Hit Rate</title>
  <style>
    :root {
      --bg: #0c0e12;
      --bg-elev: #141820;
      --bg-elev-2: #1a202c;
      --border: #232936;
      --border-strong: #313a4d;
      --text: #e6ebf5;
      --text-muted: #8b96ab;
      --text-dim: #5e687d;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --green: #34d399;
      --green-soft: rgba(52, 211, 153, 0.14);
      --amber: #fbbf24;
      --amber-soft: rgba(251, 191, 36, 0.14);
      --purple: #a78bfa;
      --red: #f87171;
      --red-soft: rgba(248, 113, 113, 0.14);
      --shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }

    html[data-theme="light"] {
      --bg: #f4f6fa;
      --bg-elev: #ffffff;
      --bg-elev-2: #f8fafc;
      --border: #e2e8f0;
      --border-strong: #cbd5e1;
      --text: #0f172a;
      --text-muted: #475569;
      --text-dim: #64748b;
      --accent: #0284c7;
      --accent-soft: rgba(2, 132, 199, 0.12);
      --green: #059669;
      --green-soft: rgba(5, 150, 105, 0.12);
      --amber: #d97706;
      --amber-soft: rgba(217, 119, 6, 0.12);
      --purple: #7c3aed;
      --red: #dc2626;
      --red-soft: rgba(220, 38, 38, 0.12);
      --shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 13px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .num { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .container { max-width: 1360px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }

    /* Header & Toolbar */
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
    }
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .brand-dot {
      width: 10px; height: 10px; border-radius: 999px;
      background: var(--accent);
      box-shadow: 0 0 0 4px var(--accent-soft);
      flex-shrink: 0;
    }
    .brand-title { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
    .brand-sub { font-size: 11px; color: var(--text-muted); }

    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .pill-group {
      display: inline-flex;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 2px;
      gap: 2px;
    }
    .pill-btn {
      border: none;
      background: transparent;
      color: var(--text-muted);
      padding: 4px 9px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
      transition: background 0.15s, color 0.15s;
    }
    .pill-btn:hover { color: var(--text); }
    .pill-btn.active { background: var(--accent-soft); color: var(--accent); }

    select, input[type="text"], .btn {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 12px;
      font-family: inherit;
      outline: none;
    }
    select:focus, input[type="text"]:focus { border-color: var(--accent); }
    .btn { cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-weight: 500; }
    .btn:hover { border-color: var(--border-strong); background: var(--bg-elev-2); }

    .sse-badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 9px; border-radius: 999px; font-size: 11px; font-weight: 500;
      border: 1px solid var(--border); background: var(--bg);
    }
    .sse-badge.live { color: var(--green); border-color: rgba(52, 211, 153, 0.3); background: var(--green-soft); }
    .sse-badge.reconnecting { color: var(--amber); border-color: rgba(251, 191, 36, 0.3); background: var(--amber-soft); }
    .sse-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

    .active-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .chip {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 3px 9px; border-radius: 999px; font-size: 11px;
      background: var(--accent-soft); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.3);
    }
    .chip button {
      border: none; background: transparent; color: inherit; cursor: pointer;
      font-size: 13px; line-height: 1; padding: 0 2px;
    }

    /* Live Running Banner */
    .live-banner {
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.1), rgba(52, 211, 153, 0.08));
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 12px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .live-banner-head { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 12px; color: var(--accent); }
    .live-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
    .live-item {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .live-item-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .live-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .live-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: var(--text-muted); }

    /* KPI Grid */
    .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 980px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 520px) { .kpi-grid { grid-template-columns: 1fr; } }

    .card {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }
    .kpi-label { font-size: 11px; color: var(--text-muted); display: flex; justify-content: space-between; align-items: center; }
    .kpi-value { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; }
    .kpi-sub { font-size: 11px; color: var(--text-muted); display: flex; flex-wrap: wrap; gap: 8px; }

    .progress-track { width: 100%; height: 6px; border-radius: 999px; background: var(--bg); border: 1px solid var(--border); overflow: hidden; margin-top: 2px; }
    .progress-fill { height: 100%; border-radius: 999px; background: var(--green); transition: width 0.25s ease; }
    .progress-fill.accent { background: var(--accent); }
    .progress-fill.amber { background: var(--amber); }

    /* Charts */
    .charts-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 860px) { .charts-grid { grid-template-columns: 1fr; } }
    .chart-header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .chart-title { font-size: 13px; font-weight: 600; }
    .chart-legend { display: flex; gap: 12px; font-size: 11px; color: var(--text-muted); align-items: center; }
    .legend-swatch { display: inline-block; width: 10px; height: 2px; vertical-align: middle; margin-right: 4px; }
    .chart-wrap { position: relative; width: 100%; min-height: 200px; }
    svg.chart-svg { width: 100%; height: 205px; display: block; overflow: visible; }
    .chart-empty {
      height: 205px; display: flex; align-items: center; justify-content: center;
      color: var(--text-dim); font-size: 12px; border: 1px dashed var(--border); border-radius: 8px;
    }
    .tooltip {
      position: fixed;
      pointer-events: none;
      z-index: 999;
      background: var(--bg-elev-2);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      padding: 8px 10px;
      box-shadow: var(--shadow);
      font-size: 11px;
      color: var(--text);
      max-width: 280px;
      display: none;
    }

    /* Tabs & Tables */
    .panel {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .panel-header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border);
    }
    .tabs { display: flex; flex-wrap: wrap; gap: 4px; }
    .tab-btn {
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-muted);
      padding: 6px 11px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
    }
    .tab-btn:hover { color: var(--text); background: var(--bg-elev-2); }
    .tab-btn.active { color: var(--accent); background: var(--accent-soft); border-color: rgba(56, 189, 248, 0.25); }

    .table-scroll { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 9px 12px; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
    th { font-size: 11px; font-weight: 600; color: var(--text-muted); background: var(--bg-elev-2); }
    th.right, td.right { text-align: right; }
    tbody tr:hover { background: var(--bg-elev-2); }
    tbody tr.clickable { cursor: pointer; }
    .wrap-cell { white-space: normal; min-width: 150px; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }

    .badge {
      display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 500;
      border: 1px solid var(--border); color: var(--text-muted);
    }
    .badge.ok { color: var(--green); background: var(--green-soft); border-color: rgba(52, 211, 153, 0.28); }
    .badge.warn { color: var(--amber); background: var(--amber-soft); border-color: rgba(251, 191, 36, 0.28); }
    .badge.err { color: var(--red); background: var(--red-soft); border-color: rgba(248, 113, 113, 0.28); }
    .badge.info { color: var(--accent); background: var(--accent-soft); border-color: rgba(56, 189, 248, 0.28); }

    .note-box {
      margin: 12px 14px 0;
      padding: 8px 11px;
      border-radius: 8px;
      background: var(--bg-elev-2);
      border: 1px solid var(--border);
      font-size: 11px;
      color: var(--text-muted);
    }
    .footer-meta { font-size: 11px; color: var(--text-dim); text-align: right; padding-bottom: 6px; }
    .empty-row { text-align: center; color: var(--text-dim); padding: 24px; }
  </style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div class="brand">
        <span class="brand-dot"></span>
        <div>
          <div class="brand-title">T3 Code Token Speed &amp; Cache Monitor</div>
          <div class="brand-sub" id="subtitleText">Reading local statev2.sqlite ...</div>
        </div>
      </div>

      <div class="controls">
        <span class="sse-badge reconnecting" id="sseBadge">
          <span class="sse-dot"></span>
          <span id="sseLabel">Connecting...</span>
        </span>

        <div class="pill-group" id="rangeGroup">
          <button class="pill-btn" data-range="24h">24h</button>
          <button class="pill-btn" data-range="7d">7d</button>
          <button class="pill-btn" data-range="30d">30d</button>
          <button class="pill-btn active" data-range="all">All</button>
        </div>

        <select id="providerSelect" title="Filter by Provider">
          <option value="">All Providers</option>
        </select>

        <select id="modelSelect" title="Filter by Model">
          <option value="">All Models</option>
        </select>

        <select id="projectSelect" title="Filter by Project">
          <option value="">All Projects</option>
        </select>

        <button class="btn" id="refreshBtn" title="Refresh now">Refresh</button>
        <button class="btn" id="themeBtn" title="Toggle light/dark theme">Light</button>
      </div>
    </header>

    <div class="active-filters" id="activeFilters" style="display:none;"></div>

    <section class="live-banner" id="liveBanner" style="display:none;">
      <div class="live-banner-head">
        <span>● Live Sessions (<span id="liveCount">0</span>)</span>
        <span class="num" id="liveTickText">Sampling live</span>
      </div>
      <div class="live-grid" id="liveGrid"></div>
    </section>

    <section class="kpi-grid">
      <div class="card">
        <div class="kpi-label">
          <span>Active Model Speed</span>
          <span class="badge info">Excl. tool wait</span>
        </div>
        <div class="kpi-value num" id="kpiActiveSpeed">—</div>
        <div class="kpi-sub num" id="kpiActiveSub">Median — · E2E —</div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>Prompt Cache Hit Rate</span>
          <span class="badge ok" id="kpiCacheBadge">Weighted</span>
        </div>
        <div class="kpi-value num" id="kpiCacheRate">—</div>
        <div class="progress-track"><div class="progress-fill" id="kpiCacheBar" style="width:0%"></div></div>
        <div class="kpi-sub num" id="kpiCacheSub">Cached — / Total Input —</div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>Output Tokens</span>
          <span class="badge">Output</span>
        </div>
        <div class="kpi-value num" id="kpiOutputTokens">—</div>
        <div class="kpi-sub num" id="kpiOutputSub">Reasoning — · Active Time —</div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>Turns Coverage</span>
          <span class="badge">Turns</span>
        </div>
        <div class="kpi-value num" id="kpiTurnsCount">—</div>
        <div class="kpi-sub num" id="kpiTurnsSub">Unavailable — · Running —</div>
      </div>
    </section>

    <section class="charts-grid">
      <div class="card">
        <div class="chart-header">
          <div class="chart-title">Token Speed Trend (tok/s)</div>
          <div class="chart-legend">
            <span><span class="legend-swatch" style="background:var(--accent)"></span>Active Speed</span>
            <span><span class="legend-swatch" style="border-top:2px dashed var(--amber);height:0"></span>E2E Speed</span>
          </div>
        </div>
        <div class="chart-wrap" id="speedChartWrap"></div>
      </div>

      <div class="card">
        <div class="chart-header">
          <div class="chart-title">Cache Hit Rate Trend (%)</div>
          <div class="chart-legend">
            <span><span class="legend-swatch" style="background:var(--green)"></span>Per-Turn Hit Rate (0% - 100%)</span>
          </div>
        </div>
        <div class="chart-wrap" id="cacheChartWrap"></div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div class="tabs" id="tabGroup">
          <button class="tab-btn active" data-tab="models">By Model</button>
          <button class="tab-btn" data-tab="threads">By Thread</button>
          <button class="tab-btn" data-tab="turns">Recent Turns</button>
          <button class="tab-btn" data-tab="history">Scan Cache</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="text" id="searchInput" placeholder="Search thread / model / project..." style="width:210px;" />
        </div>
      </div>
      <div id="tabBody"></div>
    </section>

    <div class="footer-meta num" id="footerMeta"></div>
  </div>

  <div class="tooltip" id="chartTooltip"></div>

  <script>
    const state = {
      range: 'all',
      provider: '',
      model: '',
      projectId: '',
      threadId: '',
      threadTitle: '',
      query: '',
      tab: 'models',
      data: null,
      fetching: false,
    };

    const escapeHtml = (str) => String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const fmtNum = (n) => {
      if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
      return Math.round(Number(n)).toLocaleString('en-US');
    };

    const fmtCompact = (n) => {
      if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
      const v = Number(n);
      if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + 'M';
      if (v >= 10_000) return (v / 1_000).toFixed(1) + 'K';
      return Math.round(v).toLocaleString('en-US');
    };

    const fmtSpeed = (v) => {
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
      return Number(v).toFixed(1) + ' tok/s';
    };

    const fmtPct = (v) => {
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
      return (Number(v) * 100).toFixed(1) + '%';
    };

    const fmtSec = (s) => {
      if (s === null || s === undefined || !Number.isFinite(Number(s))) return '—';
      const v = Number(s);
      if (v >= 60) {
        const m = Math.floor(v / 60);
        const rem = Math.round(v % 60);
        return m + 'm ' + rem + 's';
      }
      return v.toFixed(1) + 's';
    };

    const fmtTime = (iso) => {
      if (!iso) return '—';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      const pad = (x) => String(x).padStart(2, '0');
      return (d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    };

    function statusBadge(turn) {
      if (turn.status === 'running') return '<span class="badge info">Running</span>';
      if (turn.usageSource === 'unavailable') return '<span class="badge">Unavailable</span>';
      if (turn.status === 'completed') return '<span class="badge ok">Completed</span>';
      if (turn.status === 'failed') return '<span class="badge err">Failed</span>';
      if (turn.status === 'interrupted') return '<span class="badge warn">Interrupted</span>';
      return '<span class="badge">' + escapeHtml(turn.status || 'Unknown') + '</span>';
    }

    function applySavedTheme() {
      const saved = localStorage.getItem('t3-token-stats-theme') || 'dark';
      document.documentElement.setAttribute('data-theme', saved);
      document.getElementById('themeBtn').textContent = saved === 'dark' ? 'Light' : 'Dark';
    }

    document.getElementById('themeBtn').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('t3-token-stats-theme', next);
      document.getElementById('themeBtn').textContent = next === 'dark' ? 'Light' : 'Dark';
    });

    function buildQueryParams() {
      const params = new URLSearchParams();
      params.set('range', state.range);
      params.set('limit', '120');
      if (state.provider) params.set('provider', state.provider);
      if (state.model) params.set('model', state.model);
      if (state.projectId) params.set('projectId', state.projectId);
      if (state.threadId) params.set('threadId', state.threadId);
      if (state.query) params.set('query', state.query);
      return params.toString();
    }

    async function fetchStats() {
      if (state.fetching) return;
      state.fetching = true;
      try {
        const res = await fetch('/api/stats?' + buildQueryParams());
        if (!res.ok) throw new Error('HTTP ' + res.status);
        state.data = await res.json();
        renderAll();
      } catch (err) {
        document.getElementById('subtitleText').textContent = 'Load failed: ' + err.message;
      } finally {
        state.fetching = false;
      }
    }

    function syncSelectOptions(selectEl, items, currentValue, defaultLabel, getVal, getText) {
      const prev = currentValue || '';
      const opts = ['<option value="">' + escapeHtml(defaultLabel) + '</option>'];
      for (const item of items) {
        const val = getVal(item);
        const text = getText(item);
        const sel = val === prev ? ' selected' : '';
        opts.push('<option value="' + escapeHtml(val) + '"' + sel + '>' + escapeHtml(text) + '</option>');
      }
      selectEl.innerHTML = opts.join('');
    }

    function renderActiveFilters() {
      const container = document.getElementById('activeFilters');
      const chips = [];
      if (state.threadId) {
        chips.push(
          '<span class="chip">Thread: ' +
          escapeHtml(state.threadTitle || state.threadId) +
          ' <button type="button" data-clear="thread" title="Clear thread filter">×</button></span>'
        );
      }
      if (state.query) {
        chips.push(
          '<span class="chip">Query: ' +
          escapeHtml(state.query) +
          ' <button type="button" data-clear="query" title="Clear search query">×</button></span>'
        );
      }
      if (!chips.length) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
      }
      container.style.display = 'flex';
      container.innerHTML = chips.join('');
      container.querySelectorAll('button[data-clear]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const what = btn.getAttribute('data-clear');
          if (what === 'thread') {
            state.threadId = '';
            state.threadTitle = '';
          } else if (what === 'query') {
            state.query = '';
            document.getElementById('searchInput').value = '';
          }
          fetchStats();
        });
      });
    }

    function renderLiveBanner(liveRuns) {
      const banner = document.getElementById('liveBanner');
      const grid = document.getElementById('liveGrid');
      const countEl = document.getElementById('liveCount');
      if (!liveRuns || !liveRuns.length) {
        banner.style.display = 'none';
        return;
      }
      banner.style.display = 'flex';
      countEl.textContent = String(liveRuns.length);
      grid.innerHTML = liveRuns.map((run) => {
        const ctxPct = run.contextMaxTokens ? Math.min(100, (run.contextUsedTokens / run.contextMaxTokens) * 100) : null;
        return '<div class="live-item">' +
          '<div class="live-item-top">' +
            '<span class="live-title" title="' + escapeHtml(run.threadTitle) + '">' + escapeHtml(run.threadTitle) + '</span>' +
            '<span class="badge info num">' + escapeHtml(run.model) + '</span>' +
          '</div>' +
          '<div class="live-meta num">' +
            '<span>Provider: ' + escapeHtml(run.provider) + '</span>' +
            '<span>Elapsed: ' + fmtSec(run.elapsedSeconds) + '</span>' +
            '<span>Cache Hit: ' + fmtPct(run.cacheHitRate) + '</span>' +
            '<span>Output: ' + fmtNum(run.outputTokens) + '</span>' +
          '</div>' +
          (ctxPct !== null
            ? '<div style="font-size:11px;color:var(--text-muted);" class="num">Context: ' +
              fmtCompact(run.contextUsedTokens) + ' / ' + fmtCompact(run.contextMaxTokens) + ' (' + ctxPct.toFixed(1) + '%)' +
              '<div class="progress-track"><div class="progress-fill accent" style="width:' + ctxPct.toFixed(1) + '%"></div></div></div>'
            : '') +
        '</div>';
      }).join('');
    }

    function renderKpis(summary) {
      document.getElementById('kpiActiveSpeed').textContent = fmtSpeed(summary.weightedActiveTokPerSec);
      document.getElementById('kpiActiveSub').textContent =
        'Median ' + fmtSpeed(summary.medianActiveTokPerSec) +
        ' · P90 ' + fmtSpeed(summary.p90ActiveTokPerSec) +
        ' · E2E ' + fmtSpeed(summary.weightedE2eTokPerSec);

      const hit = summary.weightedCacheHitRate;
      const pctNum = hit !== null && hit !== undefined ? Math.max(0, Math.min(100, hit * 100)) : 0;
      document.getElementById('kpiCacheRate').textContent = fmtPct(hit);
      const bar = document.getElementById('kpiCacheBar');
      bar.style.width = pctNum.toFixed(1) + '%';
      bar.className = 'progress-fill ' + (pctNum >= 75 ? '' : pctNum >= 40 ? 'amber' : '');
      document.getElementById('kpiCacheSub').textContent =
        'Cached ' + fmtCompact(summary.cachedInputTokens) + ' / Input ' + fmtCompact(summary.totalInputTokens);

      document.getElementById('kpiOutputTokens').textContent = fmtCompact(summary.totalOutputTokens);
      const reasonPct = summary.totalOutputTokens > 0
        ? ((summary.reasoningTokens / summary.totalOutputTokens) * 100).toFixed(1) + '%'
        : '—';
      document.getElementById('kpiOutputSub').textContent =
        'Reasoning ' + fmtCompact(summary.reasoningTokens) + ' (' + reasonPct + ') · Active ' + fmtSec(summary.activeSeconds);

      document.getElementById('kpiTurnsCount').textContent =
        fmtNum(summary.measuredTurns) + ' / ' + fmtNum(summary.totalTurns);
      document.getElementById('kpiTurnsSub').textContent =
        'Unavailable ' + fmtNum(summary.unavailableTurns) + ' · Running ' + fmtNum(summary.runningTurns);
    }

    function showTooltip(evt, html) {
      const tip = document.getElementById('chartTooltip');
      tip.innerHTML = html;
      tip.style.display = 'block';
      const pad = 12;
      const x = Math.min(window.innerWidth - tip.offsetWidth - pad, evt.clientX + pad);
      const y = Math.max(pad, evt.clientY - tip.offsetHeight - pad);
      tip.style.left = x + 'px';
      tip.style.top = y + 'px';
    }
    function hideTooltip() {
      document.getElementById('chartTooltip').style.display = 'none';
    }

    function renderSpeedChart(points) {
      const wrap = document.getElementById('speedChartWrap');
      if (!points || points.length === 0) {
        wrap.innerHTML = '<div class="chart-empty">No completed measured turns match the current filters</div>';
        return;
      }

      const W = 560, H = 200;
      const m = { t: 14, r: 16, b: 26, l: 44 };
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;

      let maxY = 10;
      for (const p of points) {
        if (p.activeTokPerSec > maxY) maxY = p.activeTokPerSec;
        if ((p.e2eTokPerSec || 0) > maxY) maxY = p.e2eTokPerSec;
      }
      maxY = Math.ceil((maxY * 1.15) / 5) * 5;

      const xAt = (i) => m.l + (points.length === 1 ? pw / 2 : (i / (points.length - 1)) * pw);
      const yAt = (v) => m.t + ph - (Math.max(0, v) / maxY) * ph;

      const activePath = points.map((p, i) => (i === 0 ? 'M' : 'L') + xAt(i).toFixed(1) + ',' + yAt(p.activeTokPerSec).toFixed(1)).join(' ');
      const e2ePath = points.map((p, i) => (i === 0 ? 'M' : 'L') + xAt(i).toFixed(1) + ',' + yAt(p.e2eTokPerSec || 0).toFixed(1)).join(' ');

      let gridHtml = '';
      for (let step = 0; step <= 4; step++) {
        const val = (maxY * step) / 4;
        const y = yAt(val).toFixed(1);
        gridHtml += '<line x1="' + m.l + '" y1="' + y + '" x2="' + (W - m.r) + '" y2="' + y + '" stroke="var(--border)" stroke-width="1" />';
        gridHtml += '<text x="' + (m.l - 6) + '" y="' + (Number(y) + 3) + '" text-anchor="end" fill="var(--text-dim)" font-size="10" class="num">' + Math.round(val) + '</text>';
      }

      const xLabels = points.length >= 2
        ? '<text x="' + m.l + '" y="' + (H - 6) + '" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(points[0].startedAt)) + '</text>' +
          '<text x="' + (W - m.r) + '" y="' + (H - 6) + '" text-anchor="end" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(points[points.length - 1].startedAt)) + '</text>'
        : '<text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(points[0].startedAt)) + '</text>';

      const dotsHtml = points.map((p, i) =>
        '<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(p.activeTokPerSec).toFixed(1) + '" r="3.5" fill="var(--accent)" stroke="var(--bg-elev)" stroke-width="1.2" data-idx="' + i + '" style="cursor:pointer;" />'
      ).join('');

      wrap.innerHTML =
        '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">' +
          gridHtml +
          '<path d="' + e2ePath + '" fill="none" stroke="var(--amber)" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85" />' +
          '<path d="' + activePath + '" fill="none" stroke="var(--accent)" stroke-width="2" />' +
          dotsHtml +
          xLabels +
        '</svg>';

      wrap.querySelectorAll('circle[data-idx]').forEach((el) => {
        const p = points[Number(el.getAttribute('data-idx'))];
        el.addEventListener('mouseenter', (evt) => {
          showTooltip(evt,
            '<div style="font-weight:600;margin-bottom:3px;">' + escapeHtml(p.model) + ' (' + escapeHtml(p.provider) + ')</div>' +
            '<div style="color:var(--text-muted);margin-bottom:4px;">' + escapeHtml(p.threadTitle) + ' · ' + escapeHtml(fmtTime(p.startedAt)) + '</div>' +
            '<div class="num">Active Speed: <b>' + fmtSpeed(p.activeTokPerSec) + '</b></div>' +
            '<div class="num">E2E Speed: ' + fmtSpeed(p.e2eTokPerSec) + '</div>' +
            '<div class="num">Output / Active: ' + fmtNum(p.outputTokens) + ' tok / ' + fmtSec(p.activeSeconds) + '</div>'
          );
        });
        el.addEventListener('mousemove', (evt) => {
          const tip = document.getElementById('chartTooltip');
          if (tip.style.display === 'block') showTooltip(evt, tip.innerHTML);
        });
        el.addEventListener('mouseleave', hideTooltip);
      });
    }

    function renderCacheChart(points) {
      const wrap = document.getElementById('cacheChartWrap');
      const cachePts = (points || []).filter((p) => p.cacheHitRate !== null && p.cacheHitRate !== undefined);
      if (!cachePts.length) {
        wrap.innerHTML = '<div class="chart-empty">No cache hit rate data matches the current filters</div>';
        return;
      }

      const W = 560, H = 200;
      const m = { t: 14, r: 16, b: 26, l: 44 };
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;

      const xAt = (i) => m.l + (cachePts.length === 1 ? pw / 2 : (i / (cachePts.length - 1)) * pw);
      const yAt = (r) => m.t + ph - Math.max(0, Math.min(1, r)) * ph;

      const linePath = cachePts.map((p, i) => (i === 0 ? 'M' : 'L') + xAt(i).toFixed(1) + ',' + yAt(p.cacheHitRate).toFixed(1)).join(' ');
      const areaPath = cachePts.length > 1
        ? linePath + ' L' + xAt(cachePts.length - 1).toFixed(1) + ',' + yAt(0).toFixed(1) + ' L' + xAt(0).toFixed(1) + ',' + yAt(0).toFixed(1) + ' Z'
        : '';

      let gridHtml = '';
      for (const pct of [0, 0.25, 0.5, 0.75, 1]) {
        const y = yAt(pct).toFixed(1);
        gridHtml += '<line x1="' + m.l + '" y1="' + y + '" x2="' + (W - m.r) + '" y2="' + y + '" stroke="var(--border)" stroke-width="1" />';
        gridHtml += '<text x="' + (m.l - 6) + '" y="' + (Number(y) + 3) + '" text-anchor="end" fill="var(--text-dim)" font-size="10" class="num">' + Math.round(pct * 100) + '%</text>';
      }

      const xLabels = cachePts.length >= 2
        ? '<text x="' + m.l + '" y="' + (H - 6) + '" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(cachePts[0].startedAt)) + '</text>' +
          '<text x="' + (W - m.r) + '" y="' + (H - 6) + '" text-anchor="end" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(cachePts[cachePts.length - 1].startedAt)) + '</text>'
        : '<text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle" fill="var(--text-dim)" font-size="10" class="num">' + escapeHtml(fmtTime(cachePts[0].startedAt)) + '</text>';

      const dotsHtml = cachePts.map((p, i) =>
        '<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(p.cacheHitRate).toFixed(1) + '" r="3.5" fill="var(--green)" stroke="var(--bg-elev)" stroke-width="1.2" data-cidx="' + i + '" style="cursor:pointer;" />'
      ).join('');

      wrap.innerHTML =
        '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">' +
          gridHtml +
          (areaPath ? '<path d="' + areaPath + '" fill="var(--green)" opacity="0.12" />' : '') +
          '<path d="' + linePath + '" fill="none" stroke="var(--green)" stroke-width="2" />' +
          dotsHtml +
          xLabels +
        '</svg>';

      wrap.querySelectorAll('circle[data-cidx]').forEach((el) => {
        const p = cachePts[Number(el.getAttribute('data-cidx'))];
        el.addEventListener('mouseenter', (evt) => {
          showTooltip(evt,
            '<div style="font-weight:600;margin-bottom:3px;">' + escapeHtml(p.model) + ' (' + escapeHtml(p.provider) + ')</div>' +
            '<div style="color:var(--text-muted);margin-bottom:4px;">' + escapeHtml(p.threadTitle) + ' · ' + escapeHtml(fmtTime(p.startedAt)) + '</div>' +
            '<div class="num">Cache Hit Rate: <b>' + fmtPct(p.cacheHitRate) + '</b></div>' +
            '<div class="num">Total Input Tokens: ' + fmtNum(p.totalInputTokens) + '</div>'
          );
        });
        el.addEventListener('mousemove', (evt) => {
          const tip = document.getElementById('chartTooltip');
          if (tip.style.display === 'block') showTooltip(evt, tip.innerHTML);
        });
        el.addEventListener('mouseleave', hideTooltip);
      });
    }

    function renderTabBody() {
      const body = document.getElementById('tabBody');
      const d = state.data;
      if (!d) return;

      if (state.tab === 'models') {
        if (!d.byModel.length) {
          body.innerHTML = '<div class="empty-row">No model stats match the current filters</div>';
          return;
        }
        body.innerHTML = '<div class="table-scroll"><table><thead><tr>' +
          '<th>Provider</th><th>Model</th><th class="right">Measured / Total</th>' +
          '<th class="right">Active Speed</th><th class="right">Median / P90</th><th class="right">E2E Speed</th>' +
          '<th class="right">Cache Hit</th><th class="right">Cached / Input</th><th class="right">Output</th>' +
          '</tr></thead><tbody>' +
          d.byModel.map((m) =>
            '<tr>' +
              '<td><span class="badge">' + escapeHtml(m.provider) + '</span></td>' +
              '<td class="num"><b>' + escapeHtml(m.model) + '</b></td>' +
              '<td class="right num">' + fmtNum(m.measuredTurns) + ' / ' + fmtNum(m.totalTurns) + '</td>' +
              '<td class="right num" style="color:var(--accent);"><b>' + fmtSpeed(m.weightedActiveTokPerSec) + '</b></td>' +
              '<td class="right num">' + fmtSpeed(m.medianActiveTokPerSec) + ' / ' + fmtSpeed(m.p90ActiveTokPerSec) + '</td>' +
              '<td class="right num">' + fmtSpeed(m.weightedE2eTokPerSec) + '</td>' +
              '<td class="right num" style="color:var(--green);"><b>' + fmtPct(m.weightedCacheHitRate) + '</b></td>' +
              '<td class="right num">' + fmtCompact(m.cachedInputTokens) + ' / ' + fmtCompact(m.totalInputTokens) + '</td>' +
              '<td class="right num">' + fmtCompact(m.totalOutputTokens) + '</td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>';
        return;
      }

      if (state.tab === 'threads') {
        if (!d.byThread.length) {
          body.innerHTML = '<div class="empty-row">No thread stats match the current filters</div>';
          return;
        }
        body.innerHTML = '<div class="table-scroll"><table><thead><tr>' +
          '<th>Thread (Click to filter)</th><th>Project</th><th>Models</th><th class="right">Turns</th>' +
          '<th class="right">Active Speed</th><th class="right">Cache Hit</th><th class="right">Output</th><th class="right">Last Activity</th>' +
          '</tr></thead><tbody>' +
          d.byThread.map((th) =>
            '<tr class="clickable" data-thread-id="' + escapeHtml(th.threadId) + '" data-thread-title="' + escapeHtml(th.threadTitle) + '">' +
              '<td class="wrap-cell"><b>' + escapeHtml(th.threadTitle) + '</b></td>' +
              '<td>' + escapeHtml(th.projectTitle) + '</td>' +
              '<td class="num">' + escapeHtml((th.modelsUsed || []).join(', ')) + '</td>' +
              '<td class="right num">' + fmtNum(th.measuredTurns) + ' / ' + fmtNum(th.totalTurns) + '</td>' +
              '<td class="right num" style="color:var(--accent);"><b>' + fmtSpeed(th.weightedActiveTokPerSec) + '</b></td>' +
              '<td class="right num" style="color:var(--green);"><b>' + fmtPct(th.weightedCacheHitRate) + '</b></td>' +
              '<td class="right num">' + fmtCompact(th.totalOutputTokens) + '</td>' +
              '<td class="right num">' + escapeHtml(fmtTime(th.lastActivityAt)) + '</td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>';
        body.querySelectorAll('tr[data-thread-id]').forEach((tr) => {
          tr.addEventListener('click', () => {
            state.threadId = tr.getAttribute('data-thread-id');
            state.threadTitle = tr.getAttribute('data-thread-title');
            state.tab = 'turns';
            document.querySelectorAll('#tabGroup .tab-btn').forEach((b) => {
              b.classList.toggle('active', b.getAttribute('data-tab') === 'turns');
            });
            fetchStats();
          });
        });
        return;
      }

      if (state.tab === 'turns') {
        if (!d.turns.length) {
          body.innerHTML = '<div class="empty-row">No turns match the current filters</div>';
          return;
        }
        body.innerHTML = '<div class="table-scroll"><table><thead><tr>' +
          '<th>Started</th><th>Status</th><th>Thread</th><th>Model</th>' +
          '<th class="right">Active / Wait</th><th class="right">Active Speed</th><th class="right">E2E Speed</th>' +
          '<th class="right">Cache Hit</th><th class="right">Cached / Input</th><th class="right">Output (Reason)</th>' +
          '</tr></thead><tbody>' +
          d.turns.map((t) =>
            '<tr>' +
              '<td class="num">' + escapeHtml(fmtTime(t.startedAt)) + '</td>' +
              '<td>' + statusBadge(t) + '</td>' +
              '<td class="wrap-cell" title="' + escapeHtml(t.threadTitle) + '">' + escapeHtml(t.threadTitle) + '</td>' +
              '<td class="num">' + escapeHtml(t.model) + ' <span style="color:var(--text-dim);">(' + escapeHtml(t.provider) + ')</span></td>' +
              '<td class="right num">' + fmtSec(t.activeSeconds) + ' / ' + fmtSec(t.waitSeconds) + '</td>' +
              '<td class="right num" style="color:var(--accent);"><b>' + fmtSpeed(t.activeTokPerSec) + '</b></td>' +
              '<td class="right num">' + fmtSpeed(t.e2eTokPerSec) + '</td>' +
              '<td class="right num" style="color:var(--green);"><b>' + fmtPct(t.cacheHitRate) + '</b></td>' +
              '<td class="right num">' + fmtCompact(t.cachedInputTokens) + ' / ' + fmtCompact(t.inputTokens) + '</td>' +
              '<td class="right num">' + fmtNum(t.outputTokens) + ' (' + fmtNum(t.reasoningTokens) + ')</td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>';
        return;
      }

      if (state.tab === 'history') {
        const uc = d.usageCache;
        if (!uc) {
          body.innerHTML = '<div class="empty-row">No usage-scan-cache-v*.json file found</div>';
          return;
        }
        body.innerHTML =
          '<div class="note-box">' +
            'Source: <span class="num">' + escapeHtml(uc.file) + '</span> · Scanned <span class="num">' + fmtNum(uc.filesCount) + '</span> session files / ' +
            '<span class="num">' + fmtNum(uc.totalRequests) + '</span> requests · Overall Cache Hit <b class="num" style="color:var(--green);">' + fmtPct(uc.cacheHitRate) + '</b> · ' +
            escapeHtml(uc.note) +
          '</div>' +
          '<div class="table-scroll" style="margin-top:10px;"><table><thead><tr>' +
          '<th>Provider</th><th>Model</th><th class="right">Requests</th>' +
          '<th class="right">Cache Hit</th><th class="right">Cached Input</th><th class="right">Uncached Input</th>' +
          '<th class="right">Cache Write</th><th class="right">Output (Reason)</th>' +
          '</tr></thead><tbody>' +
          uc.byModel.map((m) =>
            '<tr>' +
              '<td><span class="badge">' + escapeHtml(m.provider) + '</span></td>' +
              '<td class="num"><b>' + escapeHtml(m.model) + '</b></td>' +
              '<td class="right num">' + fmtNum(m.requests) + '</td>' +
              '<td class="right num" style="color:var(--green);"><b>' + fmtPct(m.cacheHitRate) + '</b></td>' +
              '<td class="right num">' + fmtCompact(m.cachedInputTokens) + '</td>' +
              '<td class="right num">' + fmtCompact(m.uncachedInputTokens) + '</td>' +
              '<td class="right num">' + fmtCompact(m.cacheWriteTokens) + '</td>' +
              '<td class="right num">' + fmtCompact(m.outputTokens) + ' (' + fmtCompact(m.reasoningTokens) + ')</td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>';
      }
    }

    function renderAll() {
      const d = state.data;
      if (!d) return;

      document.getElementById('subtitleText').textContent = d.dbExists
        ? 'Read-Only Monitor · Source: ' + d.dataDir
        : 'statev2.sqlite not found (' + d.dataDir + ')';

      syncSelectOptions(
        document.getElementById('providerSelect'),
        d.filterOptions.providers || [],
        state.provider,
        'All Providers',
        (x) => x,
        (x) => x
      );
      syncSelectOptions(
        document.getElementById('modelSelect'),
        d.filterOptions.models || [],
        state.model,
        'All Models',
        (x) => x,
        (x) => x
      );
      syncSelectOptions(
        document.getElementById('projectSelect'),
        d.filterOptions.projects || [],
        state.projectId,
        'All Projects',
        (x) => x.projectId,
        (x) => x.projectTitle
      );

      renderActiveFilters();
      renderLiveBanner(d.liveRuns);
      renderKpis(d.summary);
      renderSpeedChart(d.timeseries);
      renderCacheChart(d.timeseries);
      renderTabBody();

      document.getElementById('footerMeta').textContent =
        'Last updated: ' + fmtTime(d.generatedAt) + ' · Total tool/user wait ' + fmtSec(d.summary.waitSeconds);
    }

    // Event bindings
    document.querySelectorAll('#rangeGroup .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.range = btn.getAttribute('data-range');
        document.querySelectorAll('#rangeGroup .pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        fetchStats();
      });
    });

    document.getElementById('providerSelect').addEventListener('change', (e) => {
      state.provider = e.target.value;
      fetchStats();
    });
    document.getElementById('modelSelect').addEventListener('change', (e) => {
      state.model = e.target.value;
      fetchStats();
    });
    document.getElementById('projectSelect').addEventListener('change', (e) => {
      state.projectId = e.target.value;
      fetchStats();
    });
    document.getElementById('refreshBtn').addEventListener('click', fetchStats);

    let searchTimer = null;
    document.getElementById('searchInput').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = e.target.value.trim();
        fetchStats();
      }, 220);
    });

    document.querySelectorAll('#tabGroup .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.getAttribute('data-tab');
        document.querySelectorAll('#tabGroup .tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderTabBody();
      });
    });

    function connectSse() {
      const badge = document.getElementById('sseBadge');
      const label = document.getElementById('sseLabel');
      const es = new EventSource('/api/events');

      es.onopen = () => {
        badge.className = 'sse-badge live';
        label.textContent = 'Live';
      };
      es.addEventListener('update', () => {
        fetchStats();
      });
      es.onerror = () => {
        badge.className = 'sse-badge reconnecting';
        label.textContent = 'Reconnecting...';
      };
    }

    // Live tick: if there are active running turns, refresh every 2.5s for elapsed / context updates
    setInterval(() => {
      if (state.data && state.data.liveRuns && state.data.liveRuns.length > 0) {
        fetchStats();
      }
    }, 2500);

    applySavedTheme();
    fetchStats();
    connectSse();
  </script>
</body>
</html>
`;
}
