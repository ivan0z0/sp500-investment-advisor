/* global React, ReactDOM, htm, Chart */
const { useState, useEffect, useMemo, useRef, useCallback } = React;
const html = htm.bind(React.createElement);
const IS_STATIC = Boolean(window.STATIC_MODE);
const LS_PORTFOLIO_KEY = 'sp500_advisor_portfolio_v1';
const LS_WATCHLIST_KEY = 'sp500_advisor_watchlist_v1';

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeLocalJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

function computeStaticPortfolio(rawHoldings, companiesList) {
  const map = new Map((companiesList || []).map((c) => [c.ticker, c]));
  let totalValue = 0;
  let totalCost = 0;
  const holdings = (rawHoldings || []).map((h) => {
    const cm = map.get(h.ticker) || {};
    const shares = Number(h.shares);
    const avgCost = Number(h.avg_cost);
    const price = cm.price ?? null;
    const costBasis = shares * avgCost;
    const marketValue = price !== null ? shares * price : costBasis;
    const unrealizedPl = marketValue - costBasis;
    const unrealizedPlPct = costBasis > 0 ? unrealizedPl / costBasis : null;
    totalValue += marketValue;
    totalCost += costBasis;
    return {
      ticker: h.ticker,
      name: cm.name || h.ticker,
      sector: cm.sector || 'Unknown',
      shares,
      avg_cost: avgCost,
      price,
      cost_basis: costBasis,
      market_value: marketValue,
      unrealized_pl: unrealizedPl,
      unrealized_pl_pct: unrealizedPlPct,
      notes: h.notes || null,
      pe_ratio: cm.pe_ratio ?? null,
      ev_ebitda: cm.ev_ebitda ?? null,
      revenue_cagr: cm.revenue_cagr ?? null,
      net_margin: cm.net_margin ?? null,
      roe: cm.roe ?? null,
      advisor_score: cm.advisor_score ?? null,
      advisor_stance: cm.advisor_stance ?? null,
    };
  });

  const sectorTotals = {};
  let wPeNum = 0, wPeDen = 0, wCagrNum = 0, wCagrDen = 0, wNmNum = 0, wNmDen = 0;
  for (const item of holdings) {
    const w = totalValue > 0 ? item.market_value / totalValue : 0;
    item.weight_pct = w;
    if (!sectorTotals[item.sector]) {
      sectorTotals[item.sector] = { sector: item.sector, value: 0, count: 0 };
    }
    sectorTotals[item.sector].value += item.market_value;
    sectorTotals[item.sector].count += 1;
    if (item.pe_ratio && item.pe_ratio > 0 && item.pe_ratio < 150) {
      wPeNum += item.pe_ratio * w;
      wPeDen += w;
    }
    if (item.revenue_cagr !== null && item.revenue_cagr !== undefined) {
      wCagrNum += item.revenue_cagr * w;
      wCagrDen += w;
    }
    if (item.net_margin !== null && item.net_margin !== undefined) {
      wNmNum += item.net_margin * w;
      wNmDen += w;
    }
  }
  holdings.sort((a, b) => b.market_value - a.market_value);
  const sectorAllocation = Object.values(sectorTotals)
    .map((s) => ({ ...s, weight_pct: totalValue > 0 ? s.value / totalValue : 0 }))
    .sort((a, b) => b.value - a.value);
  const totalPl = totalValue - totalCost;
  const totalPlPct = totalCost > 0 ? totalPl / totalCost : null;
  return {
    summary: {
      holdings_count: holdings.length,
      total_value: totalValue,
      total_cost: totalCost,
      total_pl: totalPl,
      total_pl_pct: totalPlPct,
      weighted_pe: wPeDen > 0 ? wPeNum / wPeDen : null,
      weighted_revenue_cagr: wCagrDen > 0 ? wCagrNum / wCagrDen : null,
      weighted_net_margin: wNmDen > 0 ? wNmNum / wNmDen : null,
    },
    holdings,
    sector_allocation: sectorAllocation,
  };
}

function computeStaticWatchlist(rawItems, companiesList) {
  const map = new Map((companiesList || []).map((c) => [c.ticker, c]));
  const items = (rawItems || []).map((item) => {
    const cm = map.get(item.ticker) || {};
    const price = cm.price ?? null;
    const target = item.target_price ?? null;
    const distance = price && target && price > 0 ? (target - price) / price : null;
    return {
      ticker: item.ticker,
      name: cm.name || item.ticker,
      sector: cm.sector || 'Unknown',
      price,
      market_cap: cm.market_cap ?? null,
      target_price: target,
      distance_to_target: distance,
      notes: item.notes || null,
      pe_ratio: cm.pe_ratio ?? null,
      ev_ebitda: cm.ev_ebitda ?? null,
      ps_ratio: cm.ps_ratio ?? null,
      p_fcf_ratio: cm.p_fcf_ratio ?? null,
      fcf_yield: cm.fcf_yield ?? null,
      revenue_cagr: cm.revenue_cagr ?? null,
      net_margin: cm.net_margin ?? null,
      roe: cm.roe ?? null,
      advisor_score: cm.advisor_score ?? null,
      advisor_stance: cm.advisor_stance ?? null,
    };
  });
  return { items, count: items.length };
}

// -------------------- Formatting Utilities --------------------
function fmtCurrency(val, decimals = 1) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(decimals)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(decimals)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(decimals)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(decimals)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

function fmtPrice(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `$${Number(val).toFixed(2)}`;
}

function fmtPct(val, showPlus = false) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const pct = val * 100;
  const prefix = showPlus && pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(1)}%`;
}

function fmtNum(val, decimals = 2, suffix = '') {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `${Number(val).toFixed(decimals)}${suffix}`;
}

function fmtMultiple(val, decimals = 1) {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  if (val <= 0 || val > 500) return '—';
  return `${Number(val).toFixed(decimals)}x`;
}

function pctColor(val) {
  if (val === null || val === undefined) return 'text-slate-400';
  if (val > 0.0001) return 'text-emerald-400';
  if (val < -0.0001) return 'text-rose-400';
  return 'text-slate-300';
}

function stanceBadgeClass(stance) {
  switch (stance) {
    case 'High Conviction Quality':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    case 'Solid Compounder':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
    case 'Hold / Selective':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'Caution / Turnaround':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    default:
      return 'bg-slate-700/40 text-slate-400 border-slate-600/40';
  }
}

const SECTOR_COLORS = {
  'Information Technology': '#38bdf8',
  'Financials': '#34d399',
  'Health Care': '#a78bfa',
  'Consumer Discretionary': '#fb923c',
  'Communication Services': '#f472b6',
  'Industrials': '#fbbf24',
  'Consumer Staples': '#2dd4bf',
  'Energy': '#f87171',
  'Utilities': '#818cf8',
  'Real Estate': '#c084fc',
  'Materials': '#a3e635',
};

function sectorDotColor(sector) {
  return SECTOR_COLORS[sector] || '#94a3b8';
}

// -------------------- Reusable Chart.js Component --------------------
function ChartCanvas({ config, height = 260 }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current || !config) return;
    if (chartRef.current) {
      chartRef.current.destroy();
    }
    chartRef.current = new Chart(canvasRef.current, config);
    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [config]);

  return html`
    <div style=${{ height: `${height}px`, position: 'relative', width: '100%' }}>
      <canvas ref=${canvasRef}></canvas>
    </div>
  `;
}

// -------------------- Header & Sync Bar --------------------
function Header({
  summary,
  syncStatus,
  activeTab,
  setActiveTab,
  onStartSync,
  globalSearch,
  setGlobalSearch,
  onSelectCompany,
  allCompanies,
}) {
  const [showDropdown, setShowDropdown] = useState(false);

  const searchMatches = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    return allCompanies
      .filter(
        (c) =>
          c.ticker.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.sector.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [globalSearch, allCompanies]);

  const progressPct =
    syncStatus && syncStatus.total > 0
      ? Math.round((syncStatus.completed / syncStatus.total) * 100)
      : 0;

  return html`
    <header class="sticky top-0 z-30 border-b border-slate-800/80 bg-slatebg/90 backdrop-blur-md">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div class="flex flex-wrap items-center justify-between gap-4 py-3.5">
          <!-- Brand -->
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-sky-600 shadow-lg shadow-emerald-500/20">
              <svg class="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 3v18h18M7 15l4-4 3 3 6-7" />
              </svg>
            </div>
            <div>
              <h1 class="text-base font-bold tracking-tight text-white sm:text-lg">
                S&P 500 Investment Advisor
              </h1>
              <p class="text-xs text-slate-400">
                Official SEC EDGAR 10-K Statements · Yahoo Finance Quotes
              </p>
            </div>
          </div>

          <!-- Global Search -->
          <div class="relative w-full sm:w-72">
            <input
              type="text"
              value=${globalSearch}
              onInput=${(e) => {
                setGlobalSearch(e.target.value);
                setShowDropdown(true);
              }}
              onFocus=${() => setShowDropdown(true)}
              onBlur=${() => setTimeout(() => setShowDropdown(false), 180)}
              placeholder="Jump to ticker or company (e.g. AAPL, NVDA)..."
              class="w-full rounded-lg border border-slate-700/80 bg-slate-900/90 px-3.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            ${showDropdown && searchMatches.length > 0 && html`
              <div class="absolute left-0 right-0 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
                ${searchMatches.map(
                  (c) => html`
                    <button
                      key=${c.ticker}
                      onMouseDown=${() => {
                        onSelectCompany(c.ticker);
                        setGlobalSearch('');
                        setShowDropdown(false);
                      }}
                      class="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-slate-800"
                    >
                      <div>
                        <span class="font-mono font-semibold text-emerald-400">${c.ticker}</span>
                        <span class="ml-2 text-slate-200">${c.name}</span>
                      </div>
                      <span class="text-[11px] text-slate-400">${c.sector}</span>
                    </button>
                  `
                )}
              </div>
            `}
          </div>

          <!-- Nav & Sync Actions -->
          <div class="flex items-center gap-2">
            <nav class="flex rounded-lg border border-slate-800 bg-slate-900/80 p-0.5 text-xs">
              <button
                onClick=${() => setActiveTab('overview')}
                class=${`rounded-md px-3 py-1.5 font-medium transition ${
                  activeTab === 'overview'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sector Overview
              </button>
              <button
                onClick=${() => setActiveTab('companies')}
                class=${`rounded-md px-3 py-1.5 font-medium transition ${
                  activeTab === 'companies'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Companies
              </button>
              <button
                onClick=${() => setActiveTab('portfolio')}
                class=${`rounded-md px-3 py-1.5 font-medium transition ${
                  activeTab === 'portfolio'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Portfolio & Watchlist
              </button>
            </nav>

            ${IS_STATIC
              ? html`
                  <span
                    title="Hosted on GitHub Pages with weekly SEC EDGAR & Yahoo Finance auto-sync"
                    class="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1.5 text-[11px] text-slate-300"
                  >
                    <span class="h-2 w-2 rounded-full bg-emerald-400"></span>
                    ${summary?.last_sync_at ? `Synced ${summary.last_sync_at.slice(0, 10)}` : 'SEC EDGAR Snapshot'}
                  </span>
                `
              : html`
                  <button
                    onClick=${() => onStartSync('full')}
                    disabled=${syncStatus?.running}
                    title="Sync all remaining S&P 500 companies from SEC EDGAR + Yahoo Finance"
                    class=${`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      syncStatus?.running
                        ? 'cursor-not-allowed border-sky-500/40 bg-sky-500/10 text-sky-300'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    }`}
                  >
                    <span class=${`h-2 w-2 rounded-full ${syncStatus?.running ? 'animate-pulse bg-sky-400' : 'bg-emerald-400'}`}></span>
                    ${syncStatus?.running ? 'Syncing...' : 'Sync All 500'}
                  </button>
                `}
          </div>
        </div>

        ${syncStatus?.running && html`
          <div class="pb-3">
            <div class="flex items-center justify-between text-[11px] text-sky-300">
              <span>${syncStatus.message}</span>
              <span class="font-mono">${progressPct}% (${syncStatus.completed}/${syncStatus.total})</span>
            </div>
            <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-300"
                style=${{ width: `${Math.max(4, progressPct)}%` }}
              ></div>
            </div>
          </div>
        `}
      </div>
    </header>
  `;
}

// -------------------- Sector Overview View --------------------
function SectorOverview({ overview, onSelectSector, onSelectCompany }) {
  const [chartMetric, setChartMetric] = useState('median_net_margin');
  const [leaderTab, setLeaderTab] = useState('top_advisor_score');

  const sectors = overview?.sectors || [];
  const summary = overview?.summary || {};
  const leaders = overview?.leaders || {};

  const metricOptions = [
    { key: 'median_net_margin', label: 'Median Net Margin (%)', unit: '%' },
    { key: 'median_operating_margin', label: 'Median Operating Margin (%)', unit: '%' },
    { key: 'median_gross_margin', label: 'Median Gross Margin (%)', unit: '%' },
    { key: 'median_revenue_cagr', label: 'Median 3Y Rev CAGR (%)', unit: '%' },
    { key: 'median_roe', label: 'Median ROE (%)', unit: '%' },
    { key: 'median_roa', label: 'Median ROA (%)', unit: '%' },
    { key: 'median_pe', label: 'Median P/E Multiple (x)', unit: 'x' },
    { key: 'median_ev_ebitda', label: 'Median EV/EBITDA (x)', unit: 'x' },
    { key: 'median_ps', label: 'Median P/S Multiple (x)', unit: 'x' },
    { key: 'median_p_fcf', label: 'Median P/FCF Multiple (x)', unit: 'x' },
  ];

  const sectorChartConfig = useMemo(() => {
    const valid = sectors.filter((s) => s[chartMetric] !== null && s[chartMetric] !== undefined);
    const sorted = [...valid].sort((a, b) => (b[chartMetric] || 0) - (a[chartMetric] || 0));
    const opt = metricOptions.find((m) => m.key === chartMetric);
    const isMultiple = opt?.unit === 'x';
    return {
      type: 'bar',
      data: {
        labels: sorted.map((s) => s.sector),
        datasets: [
          {
            label: opt ? opt.label : chartMetric,
            data: sorted.map((s) =>
              isMultiple
                ? Number((s[chartMetric] || 0).toFixed(1))
                : Number(((s[chartMetric] || 0) * 100).toFixed(2))
            ),
            backgroundColor: sorted.map((s) => sectorDotColor(s.sector) + 'cc'),
            borderColor: sorted.map((s) => sectorDotColor(s.sector)),
            borderWidth: 1,
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => (isMultiple ? `${ctx.parsed.x.toFixed(1)}x` : `${ctx.parsed.x.toFixed(1)}%`),
            },
          },
        },
        scales: {
          x: {
            grid: { color: 'rgba(148, 163, 184, 0.1)' },
            ticks: {
              color: '#94a3b8',
              callback: (v) => (isMultiple ? `${v}x` : `${v}%`),
            },
          },
          y: {
            grid: { display: false },
            ticks: { color: '#e2e8f0', font: { size: 11 } },
          },
        },
      },
    };
  }, [sectors, chartMetric]);

  const activeLeaders = leaders[leaderTab] || [];

  return html`
    <div class="space-y-6">
      <!-- Top KPI Strip -->
      <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div class="glass-panel rounded-xl p-4">
          <div class="text-xs font-medium text-slate-400">S&P 500 Coverage</div>
          <div class="mt-1.5 flex items-baseline gap-2">
            <span class="font-mono text-2xl font-bold text-white tabular-nums">
              ${summary.synced_companies || 0}
            </span>
            <span class="text-xs text-slate-400">/ ${summary.total_companies || 0} SEC 10-K synced</span>
          </div>
          <div class="mt-1 text-[11px] text-emerald-400">${summary.sector_count || 0} GICS Sectors</div>
        </div>

        <div class="glass-panel rounded-xl p-4">
          <div class="text-xs font-medium text-slate-400">Tracked Market Cap</div>
          <div class="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            ${fmtCurrency(summary.total_market_cap)}
          </div>
          <div class="mt-1 text-[11px] text-slate-400">Yahoo Finance live quotes</div>
        </div>

        <div class="glass-panel rounded-xl p-4">
          <div class="text-xs font-medium text-slate-400">Combined Annual Revenue</div>
          <div class="mt-1.5 font-mono text-2xl font-bold text-sky-300 tabular-nums">
            ${fmtCurrency(summary.total_revenue)}
          </div>
          <div class="mt-1 text-[11px] text-slate-400">Latest published 10-K FY</div>
        </div>

        <div class="glass-panel rounded-xl p-4">
          <div class="text-xs font-medium text-slate-400">Combined Net Income</div>
          <div class="mt-1.5 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            ${fmtCurrency(summary.total_net_income)}
          </div>
          <div class="mt-1 text-[11px] text-slate-400">Official SEC XBRL US-GAAP</div>
        </div>
      </div>

      <!-- Sector Comparison Chart + Leaders -->
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div class="glass-panel rounded-xl p-5 lg:col-span-2">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-semibold text-white">GICS Sector Benchmark Comparison</h2>
              <p class="text-xs text-slate-400">3-Year Growth & Profitability Medians across all 11 sectors</p>
            </div>
            <select
              value=${chartMetric}
              onChange=${(e) => setChartMetric(e.target.value)}
              class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              ${metricOptions.map(
                (m) => html`<option key=${m.key} value=${m.key}>${m.label}</option>`
              )}
            </select>
          </div>
          <${ChartCanvas} config=${sectorChartConfig} height=${330} />
        </div>

        <!-- Top Performers Leaderboard -->
        <div class="glass-panel flex flex-col rounded-xl p-5">
          <h2 class="text-sm font-semibold text-white">Advisor Standouts</h2>
          <p class="text-xs text-slate-400">Top S&P 500 performers from synced 10-K filings</p>

          <div class="mt-3 grid grid-cols-2 gap-1.5 text-[11px]">
            ${[
              ['top_advisor_score', 'Advisor Score'],
              ['top_revenue_growth', '3Y Rev CAGR'],
              ['top_net_margin', 'Net Margin'],
              ['top_roe', 'Return on Equity'],
            ].map(
              ([k, label]) => html`
                <button
                  key=${k}
                  onClick=${() => setLeaderTab(k)}
                  class=${`rounded-md border px-2 py-1.5 font-medium transition ${
                    leaderTab === k
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  ${label}
                </button>
              `
            )}
          </div>

          <div class="mt-3 flex-1 divide-y divide-slate-800/70">
            ${activeLeaders.length === 0
              ? html`<div class="py-10 text-center text-xs text-slate-500">Syncing financial data...</div>`
              : activeLeaders.map(
                  (c) => html`
                    <button
                      key=${c.ticker}
                      onClick=${() => onSelectCompany(c.ticker)}
                      class="flex w-full items-center justify-between py-2.5 text-left transition hover:bg-slate-800/40 rounded px-1.5"
                    >
                      <div class="min-w-0 pr-2">
                        <div class="flex items-center gap-2">
                          <span class="font-mono text-xs font-bold text-emerald-400">${c.ticker}</span>
                          <span class="truncate text-xs text-slate-200">${c.name}</span>
                        </div>
                        <div class="text-[11px] text-slate-500">${c.sector}</div>
                      </div>
                      <div class="text-right font-mono text-xs font-semibold tabular-nums">
                        ${leaderTab === 'top_advisor_score'
                          ? html`<span class="text-emerald-300">${c.advisor_score}/100</span>`
                          : leaderTab === 'top_revenue_growth'
                          ? html`<span class="text-emerald-400">${fmtPct(c.revenue_cagr, true)}</span>`
                          : leaderTab === 'top_net_margin'
                          ? html`<span class="text-sky-300">${fmtPct(c.net_margin)}</span>`
                          : html`<span class="text-violet-300">${fmtPct(c.roe)}</span>`}
                      </div>
                    </button>
                  `
                )}
          </div>
        </div>
      </div>

      <!-- 11 GICS Sectors Grid -->
      <div>
        <div class="mb-3 flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold text-white">S&P 500 Grouped by GICS Sector</h2>
            <p class="text-xs text-slate-400">Click any sector card to inspect its companies and 3-year statements</p>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          ${sectors.map(
            (s) => html`
              <div
                key=${s.sector}
                onClick=${() => onSelectSector(s.sector)}
                class="glass-panel group cursor-pointer rounded-xl p-4 transition hover:border-emerald-500/50 hover:bg-cardhover"
              >
                <div class="flex items-start justify-between">
                  <div class="flex items-center gap-2.5">
                    <span
                      class="h-3 w-3 rounded-full"
                      style=${{ backgroundColor: sectorDotColor(s.sector) }}
                    ></span>
                    <div>
                      <h3 class="text-sm font-semibold text-white group-hover:text-emerald-300">
                        ${s.sector}
                      </h3>
                      <p class="text-[11px] text-slate-400">
                        ${s.synced_count}/${s.company_count} synced · MCap ${fmtCurrency(s.total_market_cap)}
                      </p>
                    </div>
                  </div>
                  <span class="text-xs text-slate-500 group-hover:text-emerald-400">→</span>
                </div>

                <div class="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-900/70 p-2.5 text-center">
                  <div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-500">3Y Rev CAGR</div>
                    <div class=${`mt-0.5 font-mono text-xs font-semibold tabular-nums ${pctColor(s.median_revenue_cagr)}`}>
                      ${fmtPct(s.median_revenue_cagr, true)}
                    </div>
                  </div>
                  <div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-500">Net Margin</div>
                    <div class=${`mt-0.5 font-mono text-xs font-semibold tabular-nums ${pctColor(s.median_net_margin)}`}>
                      ${fmtPct(s.median_net_margin)}
                    </div>
                  </div>
                  <div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-500">Median ROE</div>
                    <div class=${`mt-0.5 font-mono text-xs font-semibold tabular-nums ${pctColor(s.median_roe)}`}>
                      ${fmtPct(s.median_roe)}
                    </div>
                  </div>
                </div>

                <div class="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Med P/E: <strong class="font-mono text-sky-300">${fmtMultiple(s.median_pe)}</strong></span>
                  <span>EV/EBITDA: <strong class="font-mono text-slate-200">${fmtMultiple(s.median_ev_ebitda)}</strong></span>
                  <span>ROA: <strong class="font-mono text-slate-200">${fmtPct(s.median_roa)}</strong></span>
                </div>

                <div class="mt-2.5 flex flex-wrap gap-1.5">
                  ${(s.top_tickers || []).map(
                    (tk) => html`
                      <span
                        key=${tk}
                        class="rounded bg-slate-800/90 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                      >
                        ${tk}
                      </span>
                    `
                  )}
                </div>
              </div>
            `
          )}
        </div>
      </div>
    </div>
  `;
}

// -------------------- Companies Screener Table --------------------
function CompaniesView({
  sectors,
  selectedSector,
  setSelectedSector,
  onSelectCompany,
  watchlistTickers,
  onToggleWatchlist,
  allCompanies,
}) {
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [syncedOnly, setSyncedOnly] = useState(false);
  const [viewMode, setViewMode] = useState('growth'); // growth | valuation
  const [sortBy, setSortBy] = useState('market_cap');
  const [sortDir, setSortDir] = useState('desc');

  const fetchCompanies = useCallback(async () => {
    if (IS_STATIC) {
      let items = [...(allCompanies || [])];
      if (selectedSector && selectedSector !== 'all') {
        items = items.filter((c) => c.sector.toLowerCase() === selectedSector.toLowerCase());
      }
      if (syncedOnly) {
        items = items.filter((c) => c.sync_status === 'synced' && c.latest_fy !== null);
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        items = items.filter(
          (c) =>
            c.ticker.toLowerCase().includes(q) ||
            c.name.toLowerCase().includes(q) ||
            (c.sub_industry || '').toLowerCase().includes(q)
        );
      }
      const mult = sortDir === 'asc' ? 1 : -1;
      items.sort((a, b) => {
        const av = a[sortBy];
        const bv = b[sortBy];
        if (typeof av === 'string' || typeof bv === 'string') {
          return String(av || '').localeCompare(String(bv || '')) * mult;
        }
        const aNull = av === null || av === undefined;
        const bNull = bv === null || bv === undefined;
        if (aNull && bNull) return 0;
        if (aNull) return 1;
        if (bNull) return -1;
        return (av - bv) * mult;
      });
      setCompanies(items);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams({
        sector: selectedSector || 'all',
        synced_only: String(syncedOnly),
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/companies?${params.toString()}`);
      const data = await res.json();
      setCompanies(data.companies || []);
    } finally {
      setLoading(false);
    }
  }, [selectedSector, search, syncedOnly, sortBy, sortDir, allCompanies]);

  useEffect(() => {
    const t = setTimeout(fetchCompanies, 120);
    return () => clearTimeout(t);
  }, [fetchCompanies]);

  function toggleSort(col) {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  }

  function sortIndicator(col) {
    if (sortBy !== col) return '';
    return sortDir === 'desc' ? ' ↓' : ' ↑';
  }

  return html`
    <div class="space-y-4">
      <!-- Sector Filter Pills -->
      <div class="flex flex-wrap items-center gap-2">
        <button
          onClick=${() => setSelectedSector('all')}
          class=${`rounded-full border px-3 py-1 text-xs font-medium transition ${
            selectedSector === 'all'
              ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:text-slate-200'
          }`}
        >
          All Sectors
        </button>
        ${sectors.map(
          (s) => html`
            <button
              key=${s.sector}
              onClick=${() => setSelectedSector(s.sector)}
              class=${`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                selectedSector === s.sector
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                  : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              <span
                class="h-2 w-2 rounded-full"
                style=${{ backgroundColor: sectorDotColor(s.sector) }}
              ></span>
              ${s.sector}
              <span class="text-[10px] opacity-65">(${s.synced_count}/${s.company_count})</span>
            </button>
          `
        )}
      </div>

      <!-- Controls Bar -->
      <div class="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5">
        <div class="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value=${search}
            onInput=${(e) => setSearch(e.target.value)}
            placeholder="Filter by ticker, company, or sub-industry..."
            class="w-64 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked=${syncedOnly}
              onChange=${(e) => setSyncedOnly(e.target.checked)}
              class="rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-emerald-500"
            />
            Show SEC 10-K synced only
          </label>
          <div class="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
            <button
              onClick=${() => setViewMode('growth')}
              class=${`rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'growth' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Growth & Profitability
            </button>
            <button
              onClick=${() => setViewMode('valuation')}
              class=${`rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'valuation' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Valuation Multiples
            </button>
          </div>
        </div>
        <div class="text-xs text-slate-400">
          Showing <strong class="font-mono text-white">${companies.length}</strong> companies
        </div>
      </div>

      <!-- Table -->
      <div class="glass-panel overflow-hidden rounded-xl">
        <div class="overflow-x-auto">
          <table class="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead class="bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
              ${viewMode === 'growth'
                ? html`
                    <tr>
                      <th class="w-8 px-2 py-3 text-center">★</th>
                      <th class="cursor-pointer px-3 py-3 hover:text-white" onClick=${() => toggleSort('ticker')}>
                        Company${sortIndicator('ticker')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('price')}>
                        Price${sortIndicator('price')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('market_cap')}>
                        Mkt Cap${sortIndicator('market_cap')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('revenue')}>
                        Revenue${sortIndicator('revenue')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('revenue_cagr')}>
                        3Y Rev CAGR${sortIndicator('revenue_cagr')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('net_income_cagr')}>
                        3Y NI CAGR${sortIndicator('net_income_cagr')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('gross_margin')}>
                        Gross Mgn${sortIndicator('gross_margin')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('operating_margin')}>
                        Op Mgn${sortIndicator('operating_margin')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('net_margin')}>
                        Net Mgn${sortIndicator('net_margin')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('roe')}>
                        ROE${sortIndicator('roe')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('pe_ratio')}>
                        P/E${sortIndicator('pe_ratio')}
                      </th>
                      <th class="cursor-pointer px-4 py-3 text-right hover:text-white" onClick=${() => toggleSort('advisor_score')}>
                        Advisor${sortIndicator('advisor_score')}
                      </th>
                    </tr>
                  `
                : html`
                    <tr>
                      <th class="w-8 px-2 py-3 text-center">★</th>
                      <th class="cursor-pointer px-3 py-3 hover:text-white" onClick=${() => toggleSort('ticker')}>
                        Company${sortIndicator('ticker')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('price')}>
                        Price${sortIndicator('price')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('market_cap')}>
                        Mkt Cap${sortIndicator('market_cap')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('enterprise_value')}>
                        Ent. Value${sortIndicator('enterprise_value')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('pe_ratio')}>
                        P/E${sortIndicator('pe_ratio')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('ev_ebitda')}>
                        EV/EBITDA${sortIndicator('ev_ebitda')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('ps_ratio')}>
                        P/S${sortIndicator('ps_ratio')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('pb_ratio')}>
                        P/B${sortIndicator('pb_ratio')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('p_fcf_ratio')}>
                        P/FCF${sortIndicator('p_fcf_ratio')}
                      </th>
                      <th class="cursor-pointer px-3 py-3 text-right hover:text-white" onClick=${() => toggleSort('fcf_yield')}>
                        FCF Yield${sortIndicator('fcf_yield')}
                      </th>
                      <th class="cursor-pointer px-4 py-3 text-right hover:text-white" onClick=${() => toggleSort('advisor_score')}>
                        Advisor${sortIndicator('advisor_score')}
                      </th>
                    </tr>
                  `}
            </thead>
            <tbody class="divide-y divide-slate-800/60 tabular-nums">
              ${loading
                ? html`
                    <tr>
                      <td colSpan="13" class="px-4 py-12 text-center text-slate-400">
                        Loading companies...
                      </td>
                    </tr>
                  `
                : companies.length === 0
                ? html`
                    <tr>
                      <td colSpan="13" class="px-4 py-12 text-center text-slate-400">
                        No matching companies found.
                      </td>
                    </tr>
                  `
                : companies.map((c) => {
                    const isWatched = watchlistTickers.has(c.ticker);
                    return html`
                      <tr
                        key=${c.ticker}
                        onClick=${() => onSelectCompany(c.ticker)}
                        class="table-row-hover cursor-pointer transition"
                      >
                        <td
                          class="px-2 py-3 text-center"
                          onClick=${(e) => {
                            e.stopPropagation();
                            onToggleWatchlist(c.ticker);
                          }}
                        >
                          <button
                            title=${isWatched ? 'Remove from Watchlist' : 'Add to Watchlist'}
                            class=${`text-sm transition ${isWatched ? 'text-amber-400' : 'text-slate-600 hover:text-amber-300'}`}
                          >
                            ${isWatched ? '★' : '☆'}
                          </button>
                        </td>
                        <td class="px-3 py-3">
                          <div class="flex items-center gap-2">
                            <span
                              class="h-2 w-2 shrink-0 rounded-full"
                              style=${{ backgroundColor: sectorDotColor(c.sector) }}
                            ></span>
                            <div>
                              <div class="flex items-center gap-2">
                                <span class="font-mono font-bold text-emerald-400">${c.ticker}</span>
                                <span class="max-w-[175px] truncate font-medium text-slate-100">${c.name}</span>
                              </div>
                              <div class="text-[11px] text-slate-500">${c.sector}</div>
                            </div>
                          </div>
                        </td>
                        <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtPrice(c.price)}</td>
                        <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtCurrency(c.market_cap)}</td>
                        ${viewMode === 'growth'
                          ? html`
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtCurrency(c.revenue)}</td>
                              <td class=${`px-3 py-3 text-right font-mono font-medium ${pctColor(c.revenue_cagr)}`}>
                                ${fmtPct(c.revenue_cagr, true)}
                              </td>
                              <td class=${`px-3 py-3 text-right font-mono font-medium ${pctColor(c.net_income_cagr)}`}>
                                ${fmtPct(c.net_income_cagr, true)}
                              </td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtPct(c.gross_margin)}</td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtPct(c.operating_margin)}</td>
                              <td class=${`px-3 py-3 text-right font-mono font-medium ${pctColor(c.net_margin)}`}>
                                ${fmtPct(c.net_margin)}
                              </td>
                              <td class=${`px-3 py-3 text-right font-mono ${pctColor(c.roe)}`}>
                                ${fmtPct(c.roe)}
                              </td>
                              <td class="px-3 py-3 text-right font-mono text-sky-300">${fmtMultiple(c.pe_ratio)}</td>
                            `
                          : html`
                              <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtCurrency(c.enterprise_value)}</td>
                              <td class="px-3 py-3 text-right font-mono font-medium text-sky-300">${fmtMultiple(c.pe_ratio)}</td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtMultiple(c.ev_ebitda)}</td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtMultiple(c.ps_ratio)}</td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtMultiple(c.pb_ratio)}</td>
                              <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtMultiple(c.p_fcf_ratio)}</td>
                              <td class=${`px-3 py-3 text-right font-mono font-medium ${pctColor(c.fcf_yield)}`}>
                                ${fmtPct(c.fcf_yield)}
                              </td>
                            `}
                        <td class="px-4 py-3 text-right">
                          ${c.advisor_score !== null && c.advisor_score !== undefined
                            ? html`
                                <span
                                  class=${`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${stanceBadgeClass(
                                    c.advisor_stance
                                  )}`}
                                >
                                  <span class="font-mono font-bold">${c.advisor_score}</span>
                                </span>
                              `
                            : html`<span class="text-[11px] text-slate-500">Pending</span>`}
                        </td>
                      </tr>
                    `;
                  })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// -------------------- Company 3-Year Deep Dive View --------------------
function CompanyDetailView({
  ticker,
  onBack,
  onSelectCompany,
  watchlistTickers,
  onToggleWatchlist,
  onSaveHolding,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncingOne, setSyncingOne] = useState(false);
  const [stmtTab, setStmtTab] = useState('income'); // income | balance | cashflow
  const [periodMode, setPeriodMode] = useState('combined'); // combined | annual | quarterly
  const [error, setError] = useState(null);
  const [showAddPos, setShowAddPos] = useState(false);
  const [posShares, setPosShares] = useState('');
  const [posCost, setPosCost] = useState('');
  const [posNotes, setPosNotes] = useState('');
  const [posSavedMsg, setPosSavedMsg] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = IS_STATIC
        ? `./data/details/${encodeURIComponent(ticker)}.json`
        : `/api/companies/${encodeURIComponent(ticker)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to load ${ticker}`);
      const json = await res.json();
      setData(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [ticker]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  async function handleSyncCompany() {
    setSyncingOne(true);
    try {
      const res = await fetch(`/api/sync/company/${encodeURIComponent(ticker)}`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || 'Sync failed');
      }
      await loadDetail();
    } catch (e) {
      setError(e.message);
    } finally {
      setSyncingOne(false);
    }
  }

  const company = data?.company;
  const advisor = data?.advisor;
  const benchmark = data?.sector_benchmark;
  const stmts = data?.statements_3y || [];
  const quarterlyCurrent = data?.quarterly_current_year || [];
  const quarterlyRecent = data?.quarterly_recent || [];
  const peers = data?.peers || [];

  const displayColumns = useMemo(() => {
    const annualCols = stmts.map((s) => ({
      ...s,
      _colKey: `FY-${s.fiscal_year}`,
      _title: `FY ${s.fiscal_year}`,
      _isQuarterly: false,
    }));
    const currentQCols = quarterlyCurrent.map((q) => ({
      ...q,
      _colKey: `Q-${q.period_end}`,
      _title: `${q.fiscal_quarter} ${q.fiscal_year}`,
      _isQuarterly: true,
    }));
    const recentQCols = quarterlyRecent.map((q) => ({
      ...q,
      _colKey: `Q-${q.period_end}`,
      _title: `${q.fiscal_quarter} ${q.fiscal_year}`,
      _isQuarterly: true,
    }));
    if (periodMode === 'annual') return annualCols;
    if (periodMode === 'quarterly') return recentQCols;
    return [...annualCols, ...currentQCols];
  }, [stmts, quarterlyCurrent, quarterlyRecent, periodMode]);

  // Chart 1: 3-Year P&L Bar Chart (Revenue, Gross Profit, Operating Income, Net Income)
  const pnlChartConfig = useMemo(() => {
    if (!stmts.length) return null;
    const labels = stmts.map((s) => `FY${s.fiscal_year}`);
    const toB = (v) => (v !== null && v !== undefined ? Number((v / 1e9).toFixed(2)) : null);
    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Revenue ($B)', data: stmts.map((s) => toB(s.revenue)), backgroundColor: '#38bdf8cc', borderRadius: 5 },
          { label: 'Gross Profit ($B)', data: stmts.map((s) => toB(s.gross_profit)), backgroundColor: '#818cf8cc', borderRadius: 5 },
          { label: 'Operating Inc ($B)', data: stmts.map((s) => toB(s.operating_income)), backgroundColor: '#fbbf24cc', borderRadius: 5 },
          { label: 'Net Income ($B)', data: stmts.map((s) => toB(s.net_income)), backgroundColor: '#34d399cc', borderRadius: 5 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: $${ctx.parsed.y}B` } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#e2e8f0' } },
          y: {
            grid: { color: 'rgba(148,163,184,0.1)' },
            ticks: { color: '#94a3b8', callback: (v) => `$${v}B` },
          },
        },
      },
    };
  }, [stmts]);

  // Chart 2: 3-Year Margins & Returns Trajectory
  const marginChartConfig = useMemo(() => {
    if (!stmts.length) return null;
    const labels = stmts.map((s) => `FY${s.fiscal_year}`);
    const ratio = (n, d) => (n !== null && d ? Number(((n / d) * 100).toFixed(1)) : null);
    return {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Gross Margin %',
            data: stmts.map((s) => ratio(s.gross_profit, s.revenue)),
            borderColor: '#38bdf8',
            backgroundColor: '#38bdf8',
            tension: 0.3,
          },
          {
            label: 'Operating Margin %',
            data: stmts.map((s) => ratio(s.operating_income, s.revenue)),
            borderColor: '#fbbf24',
            backgroundColor: '#fbbf24',
            tension: 0.3,
          },
          {
            label: 'Net Margin %',
            data: stmts.map((s) => ratio(s.net_income, s.revenue)),
            borderColor: '#34d399',
            backgroundColor: '#34d399',
            tension: 0.3,
          },
          {
            label: 'ROE %',
            data: stmts.map((s) => (s.stockholders_equity > 0 ? ratio(s.net_income, s.stockholders_equity) : null)),
            borderColor: '#a78bfa',
            backgroundColor: '#a78bfa',
            borderDash: [5, 4],
            tension: 0.3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}%` } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#e2e8f0' } },
          y: {
            grid: { color: 'rgba(148,163,184,0.1)' },
            ticks: { color: '#94a3b8', callback: (v) => `${v}%` },
          },
        },
      },
    };
  }, [stmts]);

  // Chart 3: Cash Flow & Balance Sheet Strength
  const cfChartConfig = useMemo(() => {
    if (!stmts.length) return null;
    const labels = stmts.map((s) => `FY${s.fiscal_year}`);
    const toB = (v) => (v !== null && v !== undefined ? Number((v / 1e9).toFixed(2)) : null);
    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Operating CF ($B)', data: stmts.map((s) => toB(s.operating_cash_flow)), backgroundColor: '#2dd4bfcc', borderRadius: 5 },
          { label: 'Free Cash Flow ($B)', data: stmts.map((s) => toB(s.free_cash_flow)), backgroundColor: '#34d399cc', borderRadius: 5 },
          { label: 'Cash & Equiv ($B)', data: stmts.map((s) => toB(s.cash_and_equivalents)), backgroundColor: '#60a5facc', borderRadius: 5 },
          { label: 'Total Debt ($B)', data: stmts.map((s) => toB(s.total_debt)), backgroundColor: '#fb7185cc', borderRadius: 5 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#cbd5e1', font: { size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: $${ctx.parsed.y}B` } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#e2e8f0' } },
          y: {
            grid: { color: 'rgba(148,163,184,0.1)' },
            ticks: { color: '#94a3b8', callback: (v) => `$${v}B` },
          },
        },
      },
    };
  }, [stmts]);

  if (loading) {
    return html`<div class="py-20 text-center text-sm text-slate-400">Loading ${ticker} 3-year SEC EDGAR analysis...</div>`;
  }
  if (error || !company) {
    return html`
      <div class="glass-panel rounded-xl p-8 text-center">
        <p class="text-sm text-rose-400">${error || 'Company not found'}</p>
        <button onClick=${onBack} class="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-xs text-white hover:bg-slate-700">
          ← Back
        </button>
      </div>
    `;
  }

  const incomeRows = [
    { label: 'Revenue', key: 'revenue', fmt: fmtCurrency, bold: true },
    { label: 'Cost of Revenue', key: 'cost_of_revenue', fmt: fmtCurrency },
    { label: 'Gross Profit', key: 'gross_profit', fmt: fmtCurrency, bold: true },
    { label: 'Gross Margin %', calc: (s) => (s.revenue ? s.gross_profit / s.revenue : null), fmt: fmtPct, subtle: true },
    { label: 'Operating Expenses', key: 'operating_expenses', fmt: fmtCurrency },
    { label: 'Operating Income (EBIT)', key: 'operating_income', fmt: fmtCurrency, bold: true },
    { label: 'Operating Margin %', calc: (s) => (s.revenue ? s.operating_income / s.revenue : null), fmt: fmtPct, subtle: true },
    { label: 'EBITDA (est.)', key: 'ebitda', fmt: fmtCurrency },
    { label: 'Net Income', key: 'net_income', fmt: fmtCurrency, bold: true },
    { label: 'Net Profit Margin %', calc: (s) => (s.revenue ? s.net_income / s.revenue : null), fmt: fmtPct, subtle: true },
    { label: 'Diluted EPS', key: 'eps_diluted', fmt: fmtPrice },
  ];

  const balanceRows = [
    { label: 'Total Assets', key: 'total_assets', fmt: fmtCurrency, bold: true },
    { label: 'Current Assets', key: 'current_assets', fmt: fmtCurrency },
    { label: 'Cash & Cash Equivalents', key: 'cash_and_equivalents', fmt: fmtCurrency, bold: true },
    { label: 'Total Liabilities', key: 'total_liabilities', fmt: fmtCurrency, bold: true },
    { label: 'Current Liabilities', key: 'current_liabilities', fmt: fmtCurrency },
    { label: 'Long-Term Debt', key: 'long_term_debt', fmt: fmtCurrency },
    { label: 'Total Debt', key: 'total_debt', fmt: fmtCurrency },
    { label: "Stockholders' Equity", key: 'stockholders_equity', fmt: fmtCurrency, bold: true },
    {
      label: 'Current Ratio',
      calc: (s) => (s.current_liabilities ? s.current_assets / s.current_liabilities : null),
      fmt: (v) => fmtNum(v, 2, 'x'),
      subtle: true,
    },
    {
      label: 'Debt-to-Equity',
      calc: (s) => (s.stockholders_equity > 0 && s.total_debt !== null ? s.total_debt / s.stockholders_equity : null),
      fmt: (v) => fmtNum(v, 2, 'x'),
      subtle: true,
    },
  ];

  const cashflowRows = [
    { label: 'Operating Cash Flow', key: 'operating_cash_flow', fmt: fmtCurrency, bold: true },
    { label: 'Capital Expenditures (CapEx)', key: 'capital_expenditures', fmt: fmtCurrency },
    { label: 'Free Cash Flow (FCF)', key: 'free_cash_flow', fmt: fmtCurrency, bold: true },
    { label: 'FCF Margin %', calc: (s) => (s.revenue && s.free_cash_flow !== null ? s.free_cash_flow / s.revenue : null), fmt: fmtPct, subtle: true },
    { label: 'Investing Cash Flow', key: 'investing_cash_flow', fmt: fmtCurrency },
    { label: 'Financing Cash Flow', key: 'financing_cash_flow', fmt: fmtCurrency },
    { label: 'Dividends Paid', key: 'dividends_paid', fmt: fmtCurrency },
  ];

  const activeRows = stmtTab === 'income' ? incomeRows : stmtTab === 'balance' ? balanceRows : cashflowRows;

  return html`
    <div class="space-y-6">
      <!-- Top Bar -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick=${onBack}
          class="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          ← Back to Dashboard
        </button>

        <div class="flex flex-wrap items-center gap-2">
          <button
            onClick=${() => onToggleWatchlist(company.ticker)}
            class=${`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              watchlistTickers.has(company.ticker)
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
            }`}
          >
            ${watchlistTickers.has(company.ticker) ? '★ On Watchlist' : '☆ Add to Watchlist'}
          </button>
          <button
            onClick=${() => {
              setPosCost(company.price ? Number(company.price).toFixed(2) : '');
              setShowAddPos((v) => !v);
            }}
            class="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
          >
            + Add to Portfolio
          </button>
          ${company.cik && html`
            <a
              href=${`https://www.sec.gov/edgar/browse/?CIK=${company.cik}`}
              target="_blank"
              rel="noopener noreferrer"
              class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-sky-300 hover:border-sky-500/50 hover:bg-slate-800"
            >
              SEC EDGAR ↗
            </a>
          `}
          ${!IS_STATIC && html`
            <button
              onClick=${handleSyncCompany}
              disabled=${syncingOne}
              class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              ${syncingOne ? 'Fetching SEC 10-K...' : 'Refresh SEC 10-K'}
            </button>
          `}
        </div>
      </div>

      ${showAddPos && html`
        <form
          onSubmit=${async (e) => {
            e.preventDefault();
            if (!posShares || Number(posShares) <= 0) return;
            await onSaveHolding({
              ticker: company.ticker,
              shares: Number(posShares),
              avg_cost: Number(posCost || company.price || 0),
              notes: posNotes || null,
            });
            setShowAddPos(false);
            setPosShares('');
            setPosNotes('');
            setPosSavedMsg(`Saved ${company.ticker} to your portfolio.`);
            setTimeout(() => setPosSavedMsg(''), 3000);
          }}
          class="glass-panel flex flex-wrap items-end gap-3 rounded-xl border-sky-500/40 p-4"
        >
          <div>
            <label class="block text-[11px] text-slate-400">Shares</label>
            <input
              type="number"
              step="any"
              required
              value=${posShares}
              onInput=${(e) => setPosShares(e.target.value)}
              placeholder="e.g. 25"
              class="mt-1 w-28 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400">Avg Cost ($)</label>
            <input
              type="number"
              step="any"
              required
              value=${posCost}
              onInput=${(e) => setPosCost(e.target.value)}
              placeholder="e.g. 180.00"
              class="mt-1 w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div class="flex-1 min-w-[180px]">
            <label class="block text-[11px] text-slate-400">Investment Thesis / Notes</label>
            <input
              type="text"
              value=${posNotes}
              onInput=${(e) => setPosNotes(e.target.value)}
              placeholder="Core long-term compounder..."
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            class="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Save Position
          </button>
        </form>
      `}

      ${posSavedMsg && html`
        <div class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs text-emerald-300">
          ✓ ${posSavedMsg}
        </div>
      `}

      <!-- Company Hero Card -->
      <div class="glass-panel rounded-xl p-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="rounded-lg bg-emerald-500/20 px-2.5 py-1 font-mono text-lg font-bold text-emerald-300">
                ${company.ticker}
              </span>
              <h2 class="text-xl font-bold text-white sm:text-2xl">${company.name}</h2>
              ${advisor?.stance && html`
                <span class=${`rounded-full border px-3 py-0.5 text-xs font-medium ${stanceBadgeClass(advisor.stance)}`}>
                  ${advisor.stance}${advisor.advisor_score !== null ? ` · ${advisor.advisor_score}/100` : ''}
                </span>
              `}
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <span class="flex items-center gap-1.5 text-slate-200">
                <span class="h-2.5 w-2.5 rounded-full" style=${{ backgroundColor: sectorDotColor(company.sector) }}></span>
                ${company.sector}
              </span>
              ${company.sub_industry && html`<span>${company.sub_industry}</span>`}
              ${company.headquarters && html`<span>${company.headquarters}</span>`}
              ${company.cik && html`<span class="font-mono text-slate-500">CIK ${company.cik}</span>`}
            </div>
          </div>

          <div class="flex flex-wrap gap-6 text-right tabular-nums">
            <div>
              <div class="text-[11px] uppercase tracking-wider text-slate-500">Share Price</div>
              <div class="font-mono text-2xl font-bold text-white">${fmtPrice(company.price)}</div>
              ${company.week52_low && company.week52_high && html`
                <div class="text-[11px] text-slate-400">
                  52W: ${fmtPrice(company.week52_low)} – ${fmtPrice(company.week52_high)}
                </div>
              `}
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wider text-slate-500">Market Cap</div>
              <div class="font-mono text-xl font-bold text-sky-300">${fmtCurrency(company.market_cap)}</div>
              <div class="text-[11px] text-slate-400">
                P/E: <span class="font-mono text-slate-200">${fmtNum(company.pe_ratio, 1, 'x')}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 6 Core Growth & Profitability KPIs -->
        <div class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          ${[
            ['3Y Rev CAGR', fmtPct(company.revenue_cagr, true), pctColor(company.revenue_cagr), benchmark?.median_revenue_cagr],
            ['3Y NI CAGR', fmtPct(company.net_income_cagr, true), pctColor(company.net_income_cagr), benchmark?.median_net_income_cagr],
            ['Gross Margin', fmtPct(company.gross_margin), 'text-slate-100', benchmark?.median_gross_margin],
            ['Operating Margin', fmtPct(company.operating_margin), 'text-slate-100', benchmark?.median_operating_margin],
            ['Net Margin', fmtPct(company.net_margin), pctColor(company.net_margin), benchmark?.median_net_margin],
            ['ROE / ROA', `${fmtPct(company.roe)} / ${fmtPct(company.roa)}`, pctColor(company.roe), benchmark?.median_roe],
          ].map(
            ([label, value, colorCls, secMed]) => html`
              <div key=${label} class="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div class="text-[11px] text-slate-400">${label}</div>
                <div class=${`mt-1 font-mono text-base font-bold tabular-nums ${colorCls}`}>${value}</div>
                ${secMed !== null && secMed !== undefined && html`
                  <div class="mt-0.5 text-[10px] text-slate-500">Sector med: ${fmtPct(secMed)}</div>
                `}
              </div>
            `
          )}
        </div>

        <!-- Valuation Multiples Strip vs Sector Median -->
        <div class="mt-4 border-t border-slate-800/80 pt-4">
          <div class="mb-2.5 flex items-center justify-between">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
              Valuation Multiples vs. ${company.sector} Median
            </span>
            <span class="text-[11px] text-slate-500">
              Enterprise Value: <strong class="font-mono text-slate-200">${fmtCurrency(company.enterprise_value)}</strong>
            </span>
          </div>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            ${[
              ['P/E', company.pe_ratio, benchmark?.median_pe, fmtMultiple],
              ['EV / EBITDA', company.ev_ebitda, benchmark?.median_ev_ebitda, fmtMultiple],
              ['Price / Sales', company.ps_ratio, benchmark?.median_ps, fmtMultiple],
              ['Price / Book', company.pb_ratio, benchmark?.median_pb, fmtMultiple],
              ['Price / FCF', company.p_fcf_ratio, benchmark?.median_p_fcf, fmtMultiple],
              ['FCF Yield', company.fcf_yield, benchmark?.median_fcf_yield, fmtPct, true],
              ['Earnings Yield', company.earnings_yield, null, fmtPct, true],
            ].map(([label, val, secVal, formatter, higherIsCheaper]) => {
              let badge = null;
              if (val && secVal && val > 0 && secVal > 0) {
                const diff = (val - secVal) / secVal;
                const isDiscount = higherIsCheaper ? diff > 0.1 : diff < -0.1;
                const isPremium = higherIsCheaper ? diff < -0.15 : diff > 0.2;
                if (isDiscount) {
                  badge = html`<span class="text-[10px] text-emerald-400">Discount</span>`;
                } else if (isPremium) {
                  badge = html`<span class="text-[10px] text-amber-400">Premium</span>`;
                }
              }
              return html`
                <div key=${label} class="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                  <div class="flex items-center justify-between text-[10px] text-slate-400">
                    <span>${label}</span>
                    ${badge}
                  </div>
                  <div class="mt-1 font-mono text-sm font-bold text-slate-100 tabular-nums">
                    ${formatter(val)}
                  </div>
                  ${secVal !== null && secVal !== undefined && html`
                    <div class="mt-0.5 text-[10px] text-slate-500">Sec: ${formatter(secVal)}</div>
                  `}
                </div>
              `;
            })}
          </div>
        </div>
      </div>

      ${stmts.length === 0
        ? html`
            <div class="glass-panel rounded-xl p-10 text-center">
              <p class="text-sm text-slate-300">
                Official SEC EDGAR 10-K statements for <strong class="font-mono text-emerald-400">${company.ticker}</strong> have not been synced yet.
              </p>
              <button
                onClick=${handleSyncCompany}
                disabled=${syncingOne}
                class="mt-4 rounded-lg bg-emerald-500 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                ${syncingOne ? 'Fetching from SEC EDGAR...' : `Fetch Official 3-Year SEC 10-K for ${company.ticker}`}
              </button>
            </div>
          `
        : html`
            <!-- Personal Investment Advisor Commentary -->
            <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div class="glass-panel rounded-xl p-5">
                <h3 class="text-sm font-semibold text-white">Personal Investment Advisor Assessment</h3>
                <p class="text-xs text-slate-400">
                  3-year 10-K + current-year 10-Q analysis vs. ${company.sector} sector benchmark
                </p>

                ${company.latest_quarter_label && html`
                  <div class="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 sm:grid-cols-4">
                    <div>
                      <div class="text-[10px] uppercase tracking-wider text-sky-300/80">Latest 10-Q</div>
                      <div class="mt-0.5 font-mono text-xs font-bold text-white">${company.latest_quarter_label}</div>
                    </div>
                    <div>
                      <div class="text-[10px] uppercase tracking-wider text-sky-300/80">Q Rev YoY</div>
                      <div class=${`mt-0.5 font-mono text-xs font-bold tabular-nums ${pctColor(company.q_revenue_yoy)}`}>
                        ${fmtPct(company.q_revenue_yoy, true)}
                      </div>
                    </div>
                    <div>
                      <div class="text-[10px] uppercase tracking-wider text-sky-300/80">Q Net Inc YoY</div>
                      <div class=${`mt-0.5 font-mono text-xs font-bold tabular-nums ${pctColor(company.q_net_income_yoy)}`}>
                        ${fmtPct(company.q_net_income_yoy, true)}
                      </div>
                    </div>
                    <div>
                      <div class="text-[10px] uppercase tracking-wider text-sky-300/80">Q Net Margin</div>
                      <div class=${`mt-0.5 font-mono text-xs font-bold tabular-nums ${pctColor(company.latest_quarter_net_margin)}`}>
                        ${fmtPct(company.latest_quarter_net_margin)}
                        ${company.q_margin_delta !== null && company.q_margin_delta !== undefined && html`
                          <span class="ml-1 text-[10px] opacity-80">(${company.q_margin_delta >= 0 ? '+' : ''}${(company.q_margin_delta * 100).toFixed(1)}pp)</span>
                        `}
                      </div>
                    </div>
                  </div>
                `}

                <div class="mt-4 space-y-3">
                  <div>
                    <div class="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Key Strengths</div>
                    ${advisor?.strengths?.length
                      ? html`
                          <ul class="mt-1.5 space-y-1.5 text-xs text-slate-200">
                            ${advisor.strengths.map(
                              (s, idx) => html`<li key=${idx} class="flex gap-2"><span class="text-emerald-400">✓</span><span>${s}</span></li>`
                            )}
                          </ul>
                        `
                      : html`<p class="mt-1 text-xs text-slate-500">No standout strengths flagged yet.</p>`}
                  </div>

                  <div class="pt-2 border-t border-slate-800/80">
                    <div class="text-[11px] font-semibold uppercase tracking-wider text-amber-400">Watchouts & Risks</div>
                    ${advisor?.watchouts?.length
                      ? html`
                          <ul class="mt-1.5 space-y-1.5 text-xs text-slate-200">
                            ${advisor.watchouts.map(
                              (w, idx) => html`<li key=${idx} class="flex gap-2"><span class="text-amber-400">!</span><span>${w}</span></li>`
                            )}
                          </ul>
                        `
                      : html`<p class="mt-1 text-xs text-emerald-400/80">No major fundamental red flags detected in the past 3 fiscal years.</p>`}
                  </div>
                </div>
              </div>

              <!-- 3Y Revenue & Earnings Chart -->
              <div class="glass-panel rounded-xl p-5">
                <h3 class="text-sm font-semibold text-white">3-Year Income Statement Trajectory</h3>
                <p class="mb-3 text-xs text-slate-400">Revenue, Gross Profit, Operating Income & Net Income ($ Billions)</p>
                <${ChartCanvas} config=${pnlChartConfig} height=${230} />
              </div>
            </div>

            <!-- Margins + Cash Flow Charts -->
            <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div class="glass-panel rounded-xl p-5">
                <h3 class="text-sm font-semibold text-white">3-Year Profitability & Return Trends</h3>
                <p class="mb-3 text-xs text-slate-400">Gross, Operating, Net Margins & Return on Equity (%)</p>
                <${ChartCanvas} config=${marginChartConfig} height=${230} />
              </div>

              <div class="glass-panel rounded-xl p-5">
                <h3 class="text-sm font-semibold text-white">Cash Flow & Balance Sheet Liquidity</h3>
                <p class="mb-3 text-xs text-slate-400">Operating Cash Flow, Free Cash Flow, Cash vs. Total Debt ($ Billions)</p>
                <${ChartCanvas} config=${cfChartConfig} height=${230} />
              </div>
            </div>

            <!-- Published Financial Statements Table (3Y 10-K + Current-Year 10-Q) -->
            <div class="glass-panel overflow-hidden rounded-xl">
              <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
                <div>
                  <h3 class="text-sm font-semibold text-white">
                    Published Financial Statements (3Y SEC 10-K + Current-Year 10-Q)
                  </h3>
                  <p class="text-xs text-slate-400">
                    Audited annual 10-K & latest quarterly 10-Q US-GAAP XBRL figures directly from SEC EDGAR
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <div class="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-[11px]">
                    ${[
                      ['combined', `3Y + Current Q (${quarterlyCurrent.length})`],
                      ['annual', '3Y Annual (10-K)'],
                      ['quarterly', `Quarterly (${quarterlyRecent.length})`],
                    ].map(
                      ([k, lbl]) => html`
                        <button
                          key=${k}
                          onClick=${() => setPeriodMode(k)}
                          class=${`rounded-md px-2.5 py-1 font-medium transition ${
                            periodMode === k
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          ${lbl}
                        </button>
                      `
                    )}
                  </div>
                  <div class="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
                    ${[
                      ['income', 'P&L / Income'],
                      ['balance', 'Balance Sheet'],
                      ['cashflow', 'Cash Flow'],
                    ].map(
                      ([k, lbl]) => html`
                        <button
                          key=${k}
                          onClick=${() => setStmtTab(k)}
                          class=${`rounded-md px-3 py-1 font-medium transition ${
                            stmtTab === k
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          ${lbl}
                        </button>
                      `
                    )}
                  </div>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="min-w-full divide-y divide-slate-800 text-xs tabular-nums">
                  <thead class="bg-slate-900/80 text-slate-400">
                    <tr>
                      <th class="px-5 py-3 text-left font-medium">Line Item</th>
                      ${displayColumns.map((col, idx) => {
                        const isFirstQ =
                          col._isQuarterly && (idx === 0 || !displayColumns[idx - 1]._isQuarterly);
                        return html`
                          <th
                            key=${col._colKey}
                            class=${`px-4 py-3 text-right font-medium ${
                              isFirstQ && periodMode === 'combined' ? 'border-l border-sky-500/40 bg-sky-500/5' : col._isQuarterly ? 'bg-sky-500/5' : ''
                            }`}
                          >
                            <div class="flex items-center justify-end gap-1.5">
                              <span class=${`font-mono text-sm font-semibold ${col._isQuarterly ? 'text-sky-300' : 'text-white'}`}>
                                ${col._title}
                              </span>
                              <span class=${`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                col._isQuarterly
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-slate-800 text-slate-400'
                              }`}>
                                ${col.form || (col._isQuarterly ? '10-Q' : '10-K')}
                              </span>
                            </div>
                            <div class="text-[10px] font-normal text-slate-500">
                              Ended ${col.period_end || '—'}
                            </div>
                          </th>
                        `;
                      })}
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-800/60">
                    ${activeRows.map(
                      (row) => html`
                        <tr key=${row.label} class=${row.subtle ? 'bg-slate-900/35' : ''}>
                          <td class=${`px-5 py-2.5 ${row.bold ? 'font-semibold text-white' : row.subtle ? 'italic text-slate-400' : 'text-slate-300'}`}>
                            ${row.label}
                          </td>
                          ${displayColumns.map((col, idx) => {
                            const val = row.calc ? row.calc(col) : col[row.key];
                            const isFirstQ =
                              col._isQuarterly && (idx === 0 || !displayColumns[idx - 1]._isQuarterly);
                            return html`
                              <td
                                key=${col._colKey}
                                class=${`px-4 py-2.5 text-right font-mono ${
                                  row.bold ? 'font-semibold text-slate-100' : 'text-slate-300'
                                } ${
                                  isFirstQ && periodMode === 'combined' ? 'border-l border-sky-500/30 bg-sky-500/5' : col._isQuarterly ? 'bg-sky-500/5' : ''
                                }`}
                              >
                                ${row.fmt(val)}
                              </td>
                            `;
                          })}
                        </tr>
                      `
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          `}

      <!-- Sector Peers Strip -->
      ${peers.length > 0 && html`
        <div class="glass-panel rounded-xl p-5">
          <h3 class="text-sm font-semibold text-white">${company.sector} Sector Peers</h3>
          <p class="mb-3 text-xs text-slate-400">Compare against other synced companies in the same GICS sector</p>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            ${peers.map(
              (p) => html`
                <button
                  key=${p.ticker}
                  onClick=${() => onSelectCompany(p.ticker)}
                  class="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-left transition hover:border-emerald-500/50 hover:bg-slate-800/70"
                >
                  <div class="flex items-center justify-between">
                    <span class="font-mono text-xs font-bold text-emerald-400">${p.ticker}</span>
                    <span class="font-mono text-[11px] text-slate-400">${fmtCurrency(p.market_cap, 0)}</span>
                  </div>
                  <div class="mt-1 truncate text-[11px] text-slate-300">${p.name}</div>
                  <div class="mt-2 flex items-center justify-between text-[10px] font-mono">
                    <span class=${pctColor(p.revenue_cagr)}>Rev ${fmtPct(p.revenue_cagr, true)}</span>
                    <span class="text-slate-400">NM ${fmtPct(p.net_margin)}</span>
                  </div>
                </button>
              `
            )}
          </div>
        </div>
      `}
    </div>
  `;
}

// -------------------- Personal Portfolio & Watchlist View --------------------
function PortfolioWatchlistView({
  portfolio,
  watchlist,
  allCompanies,
  onSaveHolding,
  onDeleteHolding,
  onSaveWatchlist,
  onDeleteWatchlist,
  onSelectCompany,
}) {
  const [pTicker, setPTicker] = useState('');
  const [pShares, setPShares] = useState('');
  const [pCost, setPCost] = useState('');
  const [pNotes, setPNotes] = useState('');
  const [pError, setPError] = useState('');

  const [wTicker, setWTicker] = useState('');
  const [wTarget, setWTarget] = useState('');
  const [wNotes, setWNotes] = useState('');
  const [wError, setWError] = useState('');

  const summary = portfolio?.summary || {};
  const holdings = portfolio?.holdings || [];
  const sectorAlloc = portfolio?.sector_allocation || [];
  const watchItems = watchlist?.items || [];

  const allocChartConfig = useMemo(() => {
    if (!sectorAlloc.length) return null;
    return {
      type: 'doughnut',
      data: {
        labels: sectorAlloc.map((s) => s.sector),
        datasets: [
          {
            data: sectorAlloc.map((s) => Number(s.value.toFixed(2))),
            backgroundColor: sectorAlloc.map((s) => sectorDotColor(s.sector) + 'dd'),
            borderColor: '#0a0f1a',
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: {
          legend: {
            position: 'right',
            labels: { color: '#cbd5e1', font: { size: 11 }, boxWidth: 10 },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const s = sectorAlloc[ctx.dataIndex];
                return `${s.sector}: ${fmtCurrency(s.value)} (${(s.weight_pct * 100).toFixed(1)}%)`;
              },
            },
          },
        },
      },
    };
  }, [sectorAlloc]);

  async function handleAddPosition(e) {
    e.preventDefault();
    setPError('');
    try {
      await onSaveHolding({
        ticker: pTicker.trim().toUpperCase(),
        shares: Number(pShares),
        avg_cost: Number(pCost),
        notes: pNotes.trim() || null,
      });
      setPTicker('');
      setPShares('');
      setPCost('');
      setPNotes('');
    } catch (err) {
      setPError(err.message);
    }
  }

  async function handleAddWatch(e) {
    e.preventDefault();
    setWError('');
    try {
      await onSaveWatchlist({
        ticker: wTicker.trim().toUpperCase(),
        target_price: wTarget ? Number(wTarget) : null,
        notes: wNotes.trim() || null,
      });
      setWTicker('');
      setWTarget('');
      setWNotes('');
    } catch (err) {
      setWError(err.message);
    }
  }

  return html`
    <div class="space-y-8">
      <!-- Portfolio Section -->
      <section class="space-y-4">
        <div>
          <h2 class="text-lg font-bold text-white">Personal Portfolio Tracker</h2>
          <p class="text-xs text-slate-400">
            Track S&P 500 positions with live P&L, GICS sector diversification, weighted valuation & advisor scores
          </p>
        </div>

        <!-- Portfolio KPIs -->
        <div class="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <div class="glass-panel rounded-xl p-4">
            <div class="text-xs text-slate-400">Total Market Value</div>
            <div class="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
              ${fmtCurrency(summary.total_value || 0, 2)}
            </div>
            <div class="mt-1 text-[11px] text-slate-500">${summary.holdings_count || 0} positions</div>
          </div>

          <div class="glass-panel rounded-xl p-4">
            <div class="text-xs text-slate-400">Total Unrealized P&L</div>
            <div class=${`mt-1 font-mono text-2xl font-bold tabular-nums ${pctColor(summary.total_pl)}`}>
              ${summary.total_pl > 0 ? '+' : ''}${fmtCurrency(summary.total_pl || 0, 2)}
            </div>
            <div class=${`mt-1 font-mono text-xs ${pctColor(summary.total_pl_pct)}`}>
              ${fmtPct(summary.total_pl_pct, true)} vs. cost ${fmtCurrency(summary.total_cost || 0, 2)}
            </div>
          </div>

          <div class="glass-panel rounded-xl p-4">
            <div class="text-xs text-slate-400">Weighted Portfolio P/E</div>
            <div class="mt-1 font-mono text-2xl font-bold text-sky-300 tabular-nums">
              ${fmtMultiple(summary.weighted_pe)}
            </div>
            <div class="mt-1 text-[11px] text-slate-500">Valuation multiple</div>
          </div>

          <div class="glass-panel rounded-xl p-4">
            <div class="text-xs text-slate-400">Weighted 3Y Rev CAGR</div>
            <div class=${`mt-1 font-mono text-2xl font-bold tabular-nums ${pctColor(summary.weighted_revenue_cagr)}`}>
              ${fmtPct(summary.weighted_revenue_cagr, true)}
            </div>
            <div class="mt-1 text-[11px] text-slate-500">Portfolio growth rate</div>
          </div>

          <div class="glass-panel rounded-xl p-4">
            <div class="text-xs text-slate-400">Weighted Net Margin</div>
            <div class="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
              ${fmtPct(summary.weighted_net_margin)}
            </div>
            <div class="mt-1 text-[11px] text-slate-500">Portfolio profitability</div>
          </div>
        </div>

        <!-- Add Position Form + Sector Allocation Chart -->
        <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit=${handleAddPosition} class="glass-panel space-y-3 rounded-xl p-5 lg:col-span-2">
            <h3 class="text-sm font-semibold text-white">Add or Update Position</h3>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label class="block text-[11px] text-slate-400">S&P 500 Ticker</label>
                <input
                  list="sp500-tickers"
                  required
                  value=${pTicker}
                  onInput=${(e) => {
                    const val = e.target.value.toUpperCase();
                    setPTicker(val);
                    const match = allCompanies.find((c) => c.ticker === val);
                    if (match && match.price && !pCost) {
                      setPCost(Number(match.price).toFixed(2));
                    }
                  }}
                  placeholder="AAPL"
                  class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white uppercase"
                />
              </div>
              <div>
                <label class="block text-[11px] text-slate-400">Shares</label>
                <input
                  type="number"
                  step="any"
                  required
                  value=${pShares}
                  onInput=${(e) => setPShares(e.target.value)}
                  placeholder="50"
                  class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label class="block text-[11px] text-slate-400">Avg Cost ($)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value=${pCost}
                  onInput=${(e) => setPCost(e.target.value)}
                  placeholder="185.00"
                  class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label class="block text-[11px] text-slate-400">Notes (optional)</label>
                <input
                  type="text"
                  value=${pNotes}
                  onInput=${(e) => setPNotes(e.target.value)}
                  placeholder="Long-term hold"
                  class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            ${pError && html`<p class="text-xs text-rose-400">${pError}</p>`}
            <button
              type="submit"
              class="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save to Portfolio
            </button>
          </form>

          <div class="glass-panel rounded-xl p-5">
            <h3 class="text-sm font-semibold text-white">Sector Allocation</h3>
            ${allocChartConfig
              ? html`<div class="mt-2"><${ChartCanvas} config=${allocChartConfig} height=${180} /></div>`
              : html`<div class="py-12 text-center text-xs text-slate-500">Add positions to see sector weights.</div>`}
          </div>
        </div>

        <!-- Holdings Table -->
        <div class="glass-panel overflow-hidden rounded-xl">
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-800 text-left text-xs tabular-nums">
              <thead class="bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th class="px-4 py-3">Holding</th>
                  <th class="px-3 py-3 text-right">Shares</th>
                  <th class="px-3 py-3 text-right">Avg Cost</th>
                  <th class="px-3 py-3 text-right">Live Price</th>
                  <th class="px-3 py-3 text-right">Market Value</th>
                  <th class="px-3 py-3 text-right">Weight</th>
                  <th class="px-3 py-3 text-right">Unrealized P&L</th>
                  <th class="px-3 py-3 text-right">P/E</th>
                  <th class="px-3 py-3 text-right">EV/EBITDA</th>
                  <th class="px-3 py-3 text-right">Advisor</th>
                  <th class="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-800/60">
                ${holdings.length === 0
                  ? html`
                      <tr>
                        <td colSpan="11" class="px-4 py-10 text-center text-slate-500">
                          No portfolio holdings yet. Add your first S&P 500 position above or from any company page.
                        </td>
                      </tr>
                    `
                  : holdings.map(
                      (h) => html`
                        <tr
                          key=${h.ticker}
                          onClick=${() => onSelectCompany(h.ticker)}
                          class="table-row-hover cursor-pointer"
                        >
                          <td class="px-4 py-3">
                            <div class="flex items-center gap-2">
                              <span class="h-2 w-2 rounded-full" style=${{ backgroundColor: sectorDotColor(h.sector) }}></span>
                              <div>
                                <span class="font-mono font-bold text-emerald-400">${h.ticker}</span>
                                <span class="ml-2 text-slate-200">${h.name}</span>
                                ${h.notes && html`<div class="text-[10px] text-slate-500">${h.notes}</div>`}
                              </div>
                            </div>
                          </td>
                          <td class="px-3 py-3 text-right font-mono text-slate-200">${fmtNum(h.shares, 2)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtPrice(h.avg_cost)}</td>
                          <td class="px-3 py-3 text-right font-mono text-white">${fmtPrice(h.price)}</td>
                          <td class="px-3 py-3 text-right font-mono font-semibold text-white">${fmtCurrency(h.market_value, 2)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtPct(h.weight_pct)}</td>
                          <td class=${`px-3 py-3 text-right font-mono font-medium ${pctColor(h.unrealized_pl)}`}>
                            ${h.unrealized_pl > 0 ? '+' : ''}${fmtCurrency(h.unrealized_pl, 2)}
                            <span class="ml-1 text-[10px]">(${fmtPct(h.unrealized_pl_pct, true)})</span>
                          </td>
                          <td class="px-3 py-3 text-right font-mono text-sky-300">${fmtMultiple(h.pe_ratio)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtMultiple(h.ev_ebitda)}</td>
                          <td class="px-3 py-3 text-right">
                            ${h.advisor_score !== null && h.advisor_score !== undefined
                              ? html`<span class=${`rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold ${stanceBadgeClass(h.advisor_stance)}`}>${h.advisor_score}</span>`
                              : '—'}
                          </td>
                          <td class="px-4 py-3 text-right" onClick=${(e) => e.stopPropagation()}>
                            <button
                              onClick=${() => onDeleteHolding(h.ticker)}
                              class="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      `
                    )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- Watchlist Section -->
      <section class="space-y-4">
        <div>
          <h2 class="text-lg font-bold text-white">Personal Watchlist & Target Buy Prices</h2>
          <p class="text-xs text-slate-400">
            Monitor S&P 500 candidates, valuation multiples, and buy-zone alerts
          </p>
        </div>

        <form onSubmit=${handleAddWatch} class="glass-panel flex flex-wrap items-end gap-3 rounded-xl p-4">
          <div>
            <label class="block text-[11px] text-slate-400">S&P 500 Ticker</label>
            <input
              list="sp500-tickers"
              required
              value=${wTicker}
              onInput=${(e) => setWTicker(e.target.value.toUpperCase())}
              placeholder="NVDA"
              class="mt-1 w-28 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white uppercase"
            />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400">Target Buy Price ($)</label>
            <input
              type="number"
              step="any"
              value=${wTarget}
              onInput=${(e) => setWTarget(e.target.value)}
              placeholder="Optional"
              class="mt-1 w-36 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div class="flex-1 min-w-[200px]">
            <label class="block text-[11px] text-slate-400">Watchlist Thesis / Catalyst</label>
            <input
              type="text"
              value=${wNotes}
              onInput=${(e) => setWNotes(e.target.value)}
              placeholder="Waiting for P/E pullback below 25x..."
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            class="rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
          >
            ★ Add to Watchlist
          </button>
          ${wError && html`<p class="w-full text-xs text-rose-400">${wError}</p>`}
        </form>

        <div class="glass-panel overflow-hidden rounded-xl">
          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-slate-800 text-left text-xs tabular-nums">
              <thead class="bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th class="px-4 py-3">Company</th>
                  <th class="px-3 py-3 text-right">Price</th>
                  <th class="px-3 py-3 text-right">Target Buy</th>
                  <th class="px-3 py-3 text-right">Signal</th>
                  <th class="px-3 py-3 text-right">P/E</th>
                  <th class="px-3 py-3 text-right">EV/EBITDA</th>
                  <th class="px-3 py-3 text-right">P/FCF</th>
                  <th class="px-3 py-3 text-right">3Y Rev CAGR</th>
                  <th class="px-3 py-3 text-right">Net Mgn</th>
                  <th class="px-3 py-3 text-right">Advisor</th>
                  <th class="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-800/60">
                ${watchItems.length === 0
                  ? html`
                      <tr>
                        <td colSpan="11" class="px-4 py-10 text-center text-slate-500">
                          Your watchlist is empty. Click ☆ on any company or add a ticker above.
                        </td>
                      </tr>
                    `
                  : watchItems.map((w) => {
                      const inBuyZone =
                        w.price !== null && w.target_price !== null && w.price <= w.target_price;
                      return html`
                        <tr
                          key=${w.ticker}
                          onClick=${() => onSelectCompany(w.ticker)}
                          class="table-row-hover cursor-pointer"
                        >
                          <td class="px-4 py-3">
                            <div class="flex items-center gap-2">
                              <span class="h-2 w-2 rounded-full" style=${{ backgroundColor: sectorDotColor(w.sector) }}></span>
                              <div>
                                <span class="font-mono font-bold text-amber-400">${w.ticker}</span>
                                <span class="ml-2 text-slate-200">${w.name}</span>
                                ${w.notes && html`<div class="text-[10px] text-slate-500">${w.notes}</div>`}
                              </div>
                            </div>
                          </td>
                          <td class="px-3 py-3 text-right font-mono text-white">${fmtPrice(w.price)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtPrice(w.target_price)}</td>
                          <td class="px-3 py-3 text-right">
                            ${w.target_price !== null && w.price !== null
                              ? inBuyZone
                                ? html`<span class="rounded-full border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">In Buy Zone</span>`
                                : html`<span class="font-mono text-[11px] text-slate-400">${fmtPct(w.distance_to_target, true)}</span>`
                              : html`<span class="text-slate-600">—</span>`}
                          </td>
                          <td class="px-3 py-3 text-right font-mono text-sky-300">${fmtMultiple(w.pe_ratio)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtMultiple(w.ev_ebitda)}</td>
                          <td class="px-3 py-3 text-right font-mono text-slate-300">${fmtMultiple(w.p_fcf_ratio)}</td>
                          <td class=${`px-3 py-3 text-right font-mono ${pctColor(w.revenue_cagr)}`}>${fmtPct(w.revenue_cagr, true)}</td>
                          <td class=${`px-3 py-3 text-right font-mono ${pctColor(w.net_margin)}`}>${fmtPct(w.net_margin)}</td>
                          <td class="px-3 py-3 text-right">
                            ${w.advisor_score !== null && w.advisor_score !== undefined
                              ? html`<span class=${`rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold ${stanceBadgeClass(w.advisor_stance)}`}>${w.advisor_score}</span>`
                              : '—'}
                          </td>
                          <td class="px-4 py-3 text-right" onClick=${(e) => e.stopPropagation()}>
                            <button
                              onClick=${() => onDeleteWatchlist(w.ticker)}
                              class="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      `;
                    })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <datalist id="sp500-tickers">
        ${allCompanies.map(
          (c) => html`<option key=${c.ticker} value=${c.ticker}>${c.name} (${c.sector})</option>`
        )}
      </datalist>
    </div>
  `;
}

// -------------------- Main App --------------------
function App() {
  const [activeTab, setActiveTab] = useState('overview'); // overview | companies | portfolio
  const [selectedSector, setSelectedSector] = useState('all');
  const [selectedTicker, setSelectedTicker] = useState(null);
  const [overview, setOverview] = useState(null);
  const [allCompanies, setAllCompanies] = useState([]);
  const [portfolio, setPortfolio] = useState(null);
  const [watchlist, setWatchlist] = useState({ items: [], count: 0 });
  const [syncStatus, setSyncStatus] = useState(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    try {
      if (IS_STATIC) {
        const [ovRes, compRes] = await Promise.all([
          fetch('./data/overview.json'),
          fetch('./data/companies.json'),
        ]);
        const [ov, comp] = await Promise.all([ovRes.json(), compRes.json()]);
        const list = comp.companies || [];
        setOverview(ov);
        setSyncStatus(ov.sync_status);
        setAllCompanies(list);
        setPortfolio(computeStaticPortfolio(readLocalJson(LS_PORTFOLIO_KEY, []), list));
        setWatchlist(computeStaticWatchlist(readLocalJson(LS_WATCHLIST_KEY, []), list));
        return;
      }

      const [ovRes, compRes, portRes, watchRes] = await Promise.all([
        fetch('/api/overview'),
        fetch('/api/companies?sort_by=market_cap&sort_dir=desc'),
        fetch('/api/portfolio'),
        fetch('/api/watchlist'),
      ]);
      const [ov, comp, port, watch] = await Promise.all([
        ovRes.json(),
        compRes.json(),
        portRes.json(),
        watchRes.json(),
      ]);
      setOverview(ov);
      setSyncStatus(ov.sync_status);
      setAllCompanies(comp.companies || []);
      setPortfolio(port);
      setWatchlist(watch);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const watchlistTickers = useMemo(
    () => new Set((watchlist?.items || []).map((i) => i.ticker)),
    [watchlist]
  );

  async function handleSaveHolding(payload) {
    if (IS_STATIC) {
      const tk = payload.ticker.trim().toUpperCase();
      if (!allCompanies.some((c) => c.ticker === tk)) {
        throw new Error(`Ticker ${tk} is not in the S&P 500 database`);
      }
      const prev = readLocalJson(LS_PORTFOLIO_KEY, []).filter((h) => h.ticker !== tk);
      const next = [...prev, { ...payload, ticker: tk }];
      writeLocalJson(LS_PORTFOLIO_KEY, next);
      setPortfolio(computeStaticPortfolio(next, allCompanies));
      return;
    }
    const res = await fetch('/api/portfolio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Failed to save position');
    setPortfolio(data);
  }

  async function handleDeleteHolding(ticker) {
    if (IS_STATIC) {
      const next = readLocalJson(LS_PORTFOLIO_KEY, []).filter((h) => h.ticker !== ticker);
      writeLocalJson(LS_PORTFOLIO_KEY, next);
      setPortfolio(computeStaticPortfolio(next, allCompanies));
      return;
    }
    const res = await fetch(`/api/portfolio/${encodeURIComponent(ticker)}`, { method: 'DELETE' });
    setPortfolio(await res.json());
  }

  async function handleSaveWatchlist(payload) {
    if (IS_STATIC) {
      const tk = payload.ticker.trim().toUpperCase();
      if (!allCompanies.some((c) => c.ticker === tk)) {
        throw new Error(`Ticker ${tk} is not in the S&P 500 database`);
      }
      const prev = readLocalJson(LS_WATCHLIST_KEY, []).filter((w) => w.ticker !== tk);
      const next = [{ ...payload, ticker: tk }, ...prev];
      writeLocalJson(LS_WATCHLIST_KEY, next);
      setWatchlist(computeStaticWatchlist(next, allCompanies));
      return;
    }
    const res = await fetch('/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Failed to update watchlist');
    setWatchlist(data);
  }

  async function handleDeleteWatchlist(ticker) {
    if (IS_STATIC) {
      const next = readLocalJson(LS_WATCHLIST_KEY, []).filter((w) => w.ticker !== ticker);
      writeLocalJson(LS_WATCHLIST_KEY, next);
      setWatchlist(computeStaticWatchlist(next, allCompanies));
      return;
    }
    const res = await fetch(`/api/watchlist/${encodeURIComponent(ticker)}`, { method: 'DELETE' });
    setWatchlist(await res.json());
  }

  async function handleToggleWatchlist(ticker) {
    if (watchlistTickers.has(ticker)) {
      await handleDeleteWatchlist(ticker);
    } else {
      await handleSaveWatchlist({ ticker, target_price: null, notes: null });
    }
  }

  // Poll sync status while running
  useEffect(() => {
    if (!syncStatus?.running) return;
    const id = setInterval(async () => {
      try {
        const res = await fetch('/api/sync/status');
        const st = await res.json();
        setSyncStatus(st);
        if (!st.running) {
          loadOverview();
        }
      } catch (_) {}
    }, 2500);
    return () => clearInterval(id);
  }, [syncStatus?.running, loadOverview]);

  async function handleStartSync(mode = 'full') {
    const res = await fetch('/api/sync/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, include_quotes: true }),
    });
    const data = await res.json();
    setSyncStatus(data.status);
  }

  function handleSelectSector(sectorName) {
    setSelectedSector(sectorName);
    setSelectedTicker(null);
    setActiveTab('companies');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleSelectCompany(ticker) {
    setSelectedTicker(ticker);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return html`
    <div class="min-h-screen pb-16">
      <${Header}
        summary=${overview?.summary}
        syncStatus=${syncStatus}
        activeTab=${activeTab}
        setActiveTab=${(tab) => {
          setSelectedTicker(null);
          setActiveTab(tab);
        }}
        onStartSync=${handleStartSync}
        globalSearch=${globalSearch}
        setGlobalSearch=${setGlobalSearch}
        onSelectCompany=${handleSelectCompany}
        allCompanies=${allCompanies}
      />

      <main class="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8">
        ${loading
          ? html`<div class="py-24 text-center text-sm text-slate-400">Loading S&P 500 Financial Dashboard...</div>`
          : selectedTicker
          ? html`
              <${CompanyDetailView}
                ticker=${selectedTicker}
                onBack=${() => setSelectedTicker(null)}
                onSelectCompany=${handleSelectCompany}
                watchlistTickers=${watchlistTickers}
                onToggleWatchlist=${handleToggleWatchlist}
                onSaveHolding=${handleSaveHolding}
              />
            `
          : activeTab === 'overview'
          ? html`
              <${SectorOverview}
                overview=${overview}
                onSelectSector=${handleSelectSector}
                onSelectCompany=${handleSelectCompany}
              />
            `
          : activeTab === 'portfolio'
          ? html`
              <${PortfolioWatchlistView}
                portfolio=${portfolio}
                watchlist=${watchlist}
                allCompanies=${allCompanies}
                onSaveHolding=${handleSaveHolding}
                onDeleteHolding=${handleDeleteHolding}
                onSaveWatchlist=${handleSaveWatchlist}
                onDeleteWatchlist=${handleDeleteWatchlist}
                onSelectCompany=${handleSelectCompany}
              />
            `
          : html`
              <${CompaniesView}
                sectors=${overview?.sectors || []}
                selectedSector=${selectedSector}
                setSelectedSector=${setSelectedSector}
                onSelectCompany=${handleSelectCompany}
                watchlistTickers=${watchlistTickers}
                onToggleWatchlist=${handleToggleWatchlist}
                allCompanies=${allCompanies}
              />
            `}
      </main>
    </div>
  `;
}

ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
