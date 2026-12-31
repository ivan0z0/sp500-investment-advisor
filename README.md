# S&P 500 Personal Investment Advisor Dashboard

A local full-stack financial analysis dashboard consolidating **S&P 500** companies grouped by all **11 GICS sectors**, powered by:

- **Official SEC EDGAR XBRL Company Facts API** (`data.sec.gov`): Audited 3-year **Income Statements (P&L)**, **Balance Sheets**, and **Cash Flow Statements** directly from official `10-K` filings (free, no API key required).
- **Yahoo Finance (`yfinance`)**: Recent share prices, market capitalization, P/E ratios, dividend yields, and 52-week ranges.
- **SQLite local cache** (`data/sp500_finance.db`): Fast instant queries after syncing.

## Key Features

- **Sector Overview**: 11 GICS sector cards & interactive benchmark chart comparing Median 3Y Revenue CAGR, Gross/Operating/Net Margins, ROE, and ROA.
- **Companies by Sector Screener**: Filter by sector, search by ticker/company/sub-industry, and sort by any growth, profitability, or valuation metric.
- **Company 3-Year Deep Dive**:
  - Personal Investment Advisor score (0–100), stance badge, key strengths, watchouts, and comparison against GICS sector medians.
  - Interactive 3-year charts (Income Statement trajectory, Margin & ROE trends, Cash Flow & Debt/Cash liquidity).
  - Side-by-side 3-year **P&L**, **Balance Sheet**, and **Cash Flow Statement** tables with direct links to official SEC EDGAR filings.
  - On-demand single-company SEC 10-K refresh or full S&P 500 background sync.

## Running Locally

1. Start the FastAPI + React dashboard server:
   ```bash
   .venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8000
   ```
2. Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.
3. Optional CLI full sync of all ~500 S&P 500 companies (~2 minutes respecting SEC rate limits):
   ```bash
   .venv/bin/python -m backend.sync --all
   ```
