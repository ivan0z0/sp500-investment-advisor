from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "sp500_finance.db"


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    ensure_data_dir()
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS companies (
                ticker TEXT PRIMARY KEY,
                cik TEXT,
                name TEXT NOT NULL,
                sector TEXT NOT NULL,
                sub_industry TEXT,
                headquarters TEXT,
                founded TEXT,
                price REAL,
                market_cap REAL,
                pe_ratio REAL,
                dividend_yield REAL,
                week52_high REAL,
                week52_low REAL,
                price_updated_at TEXT,
                financials_updated_at TEXT,
                sync_status TEXT DEFAULT 'pending',
                sync_error TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_companies_sector ON companies(sector);
            CREATE INDEX IF NOT EXISTS idx_companies_status ON companies(sync_status);

            CREATE TABLE IF NOT EXISTS financial_statements (
                ticker TEXT NOT NULL,
                fiscal_year INTEGER NOT NULL,
                period_end TEXT,
                filing_date TEXT,
                form TEXT,
                -- Income Statement (P&L)
                revenue REAL,
                cost_of_revenue REAL,
                gross_profit REAL,
                operating_expenses REAL,
                operating_income REAL,
                net_income REAL,
                eps_diluted REAL,
                ebitda REAL,
                -- Balance Sheet
                total_assets REAL,
                current_assets REAL,
                cash_and_equivalents REAL,
                total_liabilities REAL,
                current_liabilities REAL,
                long_term_debt REAL,
                total_debt REAL,
                stockholders_equity REAL,
                -- Cash Flow Statement
                operating_cash_flow REAL,
                capital_expenditures REAL,
                free_cash_flow REAL,
                investing_cash_flow REAL,
                financing_cash_flow REAL,
                dividends_paid REAL,
                PRIMARY KEY (ticker, fiscal_year),
                FOREIGN KEY (ticker) REFERENCES companies(ticker) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_fin_ticker_fy ON financial_statements(ticker, fiscal_year DESC);

            CREATE TABLE IF NOT EXISTS quarterly_statements (
                ticker TEXT NOT NULL,
                period_end TEXT NOT NULL,
                fiscal_year INTEGER NOT NULL,
                fiscal_quarter TEXT NOT NULL,
                filing_date TEXT,
                form TEXT,
                -- Income Statement (P&L)
                revenue REAL,
                cost_of_revenue REAL,
                gross_profit REAL,
                operating_expenses REAL,
                operating_income REAL,
                net_income REAL,
                eps_diluted REAL,
                ebitda REAL,
                -- Balance Sheet
                total_assets REAL,
                current_assets REAL,
                cash_and_equivalents REAL,
                total_liabilities REAL,
                current_liabilities REAL,
                long_term_debt REAL,
                total_debt REAL,
                stockholders_equity REAL,
                -- Cash Flow Statement
                operating_cash_flow REAL,
                capital_expenditures REAL,
                free_cash_flow REAL,
                investing_cash_flow REAL,
                financing_cash_flow REAL,
                dividends_paid REAL,
                PRIMARY KEY (ticker, period_end),
                FOREIGN KEY (ticker) REFERENCES companies(ticker) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_qfin_ticker_end ON quarterly_statements(ticker, period_end DESC);

            CREATE TABLE IF NOT EXISTS sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT
            );

            CREATE TABLE IF NOT EXISTS portfolio_holdings (
                ticker TEXT PRIMARY KEY,
                shares REAL NOT NULL,
                avg_cost REAL NOT NULL,
                notes TEXT,
                updated_at TEXT,
                FOREIGN KEY (ticker) REFERENCES companies(ticker) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS watchlist (
                ticker TEXT PRIMARY KEY,
                target_price REAL,
                notes TEXT,
                added_at TEXT,
                FOREIGN KEY (ticker) REFERENCES companies(ticker) ON DELETE CASCADE
            );
            """
        )


def upsert_companies(records: List[Dict[str, Any]]) -> int:
    if not records:
        return 0
    with get_conn() as conn:
        conn.executemany(
            """
            INSERT INTO companies (ticker, cik, name, sector, sub_industry, headquarters, founded)
            VALUES (:ticker, :cik, :name, :sector, :sub_industry, :headquarters, :founded)
            ON CONFLICT(ticker) DO UPDATE SET
                cik = COALESCE(excluded.cik, companies.cik),
                name = excluded.name,
                sector = excluded.sector,
                sub_industry = COALESCE(excluded.sub_industry, companies.sub_industry),
                headquarters = COALESCE(excluded.headquarters, companies.headquarters),
                founded = COALESCE(excluded.founded, companies.founded)
            """,
            records,
        )
    return len(records)


def upsert_financial_statements(ticker: str, statements: List[Dict[str, Any]], updated_at: str) -> None:
    with get_conn() as conn:
        for st in statements:
            st_copy = dict(st)
            st_copy["ticker"] = ticker
            conn.execute(
                """
                INSERT INTO financial_statements (
                    ticker, fiscal_year, period_end, filing_date, form,
                    revenue, cost_of_revenue, gross_profit, operating_expenses,
                    operating_income, net_income, eps_diluted, ebitda,
                    total_assets, current_assets, cash_and_equivalents,
                    total_liabilities, current_liabilities, long_term_debt,
                    total_debt, stockholders_equity,
                    operating_cash_flow, capital_expenditures, free_cash_flow,
                    investing_cash_flow, financing_cash_flow, dividends_paid
                ) VALUES (
                    :ticker, :fiscal_year, :period_end, :filing_date, :form,
                    :revenue, :cost_of_revenue, :gross_profit, :operating_expenses,
                    :operating_income, :net_income, :eps_diluted, :ebitda,
                    :total_assets, :current_assets, :cash_and_equivalents,
                    :total_liabilities, :current_liabilities, :long_term_debt,
                    :total_debt, :stockholders_equity,
                    :operating_cash_flow, :capital_expenditures, :free_cash_flow,
                    :investing_cash_flow, :financing_cash_flow, :dividends_paid
                )
                ON CONFLICT(ticker, fiscal_year) DO UPDATE SET
                    period_end = excluded.period_end,
                    filing_date = excluded.filing_date,
                    form = excluded.form,
                    revenue = excluded.revenue,
                    cost_of_revenue = excluded.cost_of_revenue,
                    gross_profit = excluded.gross_profit,
                    operating_expenses = excluded.operating_expenses,
                    operating_income = excluded.operating_income,
                    net_income = excluded.net_income,
                    eps_diluted = excluded.eps_diluted,
                    ebitda = excluded.ebitda,
                    total_assets = excluded.total_assets,
                    current_assets = excluded.current_assets,
                    cash_and_equivalents = excluded.cash_and_equivalents,
                    total_liabilities = excluded.total_liabilities,
                    current_liabilities = excluded.current_liabilities,
                    long_term_debt = excluded.long_term_debt,
                    total_debt = excluded.total_debt,
                    stockholders_equity = excluded.stockholders_equity,
                    operating_cash_flow = excluded.operating_cash_flow,
                    capital_expenditures = excluded.capital_expenditures,
                    free_cash_flow = excluded.free_cash_flow,
                    investing_cash_flow = excluded.investing_cash_flow,
                    financing_cash_flow = excluded.financing_cash_flow,
                    dividends_paid = excluded.dividends_paid
                """,
                st_copy,
            )
        conn.execute(
            """
            UPDATE companies
            SET financials_updated_at = ?, sync_status = 'synced', sync_error = NULL
            WHERE ticker = ?
            """,
            (updated_at, ticker),
        )


def upsert_quarterly_statements(ticker: str, statements: List[Dict[str, Any]]) -> None:
    if not statements:
        return
    with get_conn() as conn:
        for st in statements:
            st_copy = dict(st)
            st_copy["ticker"] = ticker
            conn.execute(
                """
                INSERT INTO quarterly_statements (
                    ticker, period_end, fiscal_year, fiscal_quarter, filing_date, form,
                    revenue, cost_of_revenue, gross_profit, operating_expenses,
                    operating_income, net_income, eps_diluted, ebitda,
                    total_assets, current_assets, cash_and_equivalents,
                    total_liabilities, current_liabilities, long_term_debt,
                    total_debt, stockholders_equity,
                    operating_cash_flow, capital_expenditures, free_cash_flow,
                    investing_cash_flow, financing_cash_flow, dividends_paid
                ) VALUES (
                    :ticker, :period_end, :fiscal_year, :fiscal_quarter, :filing_date, :form,
                    :revenue, :cost_of_revenue, :gross_profit, :operating_expenses,
                    :operating_income, :net_income, :eps_diluted, :ebitda,
                    :total_assets, :current_assets, :cash_and_equivalents,
                    :total_liabilities, :current_liabilities, :long_term_debt,
                    :total_debt, :stockholders_equity,
                    :operating_cash_flow, :capital_expenditures, :free_cash_flow,
                    :investing_cash_flow, :financing_cash_flow, :dividends_paid
                )
                ON CONFLICT(ticker, period_end) DO UPDATE SET
                    fiscal_year = excluded.fiscal_year,
                    fiscal_quarter = excluded.fiscal_quarter,
                    filing_date = excluded.filing_date,
                    form = excluded.form,
                    revenue = excluded.revenue,
                    cost_of_revenue = excluded.cost_of_revenue,
                    gross_profit = excluded.gross_profit,
                    operating_expenses = excluded.operating_expenses,
                    operating_income = excluded.operating_income,
                    net_income = excluded.net_income,
                    eps_diluted = excluded.eps_diluted,
                    ebitda = excluded.ebitda,
                    total_assets = excluded.total_assets,
                    current_assets = excluded.current_assets,
                    cash_and_equivalents = excluded.cash_and_equivalents,
                    total_liabilities = excluded.total_liabilities,
                    current_liabilities = excluded.current_liabilities,
                    long_term_debt = excluded.long_term_debt,
                    total_debt = excluded.total_debt,
                    stockholders_equity = excluded.stockholders_equity,
                    operating_cash_flow = excluded.operating_cash_flow,
                    capital_expenditures = excluded.capital_expenditures,
                    free_cash_flow = excluded.free_cash_flow,
                    investing_cash_flow = excluded.investing_cash_flow,
                    financing_cash_flow = excluded.financing_cash_flow,
                    dividends_paid = excluded.dividends_paid
                """,
                st_copy,
            )


def get_all_quarterly_financials() -> Dict[str, List[Dict[str, Any]]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM quarterly_statements ORDER BY ticker, period_end ASC"
        ).fetchall()
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        d = dict(r)
        grouped.setdefault(d["ticker"], []).append(d)
    return grouped


def get_company_quarterly_financials(ticker: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM quarterly_statements WHERE ticker = ? ORDER BY period_end ASC",
            (ticker.upper(),),
        ).fetchall()
        return [dict(r) for r in rows]


def mark_company_error(ticker: str, error_msg: str) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE companies
            SET sync_status = 'error', sync_error = ?
            WHERE ticker = ?
            """,
            (error_msg[:500], ticker),
        )


def update_market_quotes(quotes: List[Dict[str, Any]], updated_at: str) -> int:
    if not quotes:
        return 0
    with get_conn() as conn:
        for q in quotes:
            conn.execute(
                """
                UPDATE companies
                SET price = COALESCE(:price, price),
                    market_cap = COALESCE(:market_cap, market_cap),
                    pe_ratio = COALESCE(:pe_ratio, pe_ratio),
                    dividend_yield = COALESCE(:dividend_yield, dividend_yield),
                    week52_high = COALESCE(:week52_high, week52_high),
                    week52_low = COALESCE(:week52_low, week52_low),
                    price_updated_at = :updated_at
                WHERE ticker = :ticker
                """,
                {
                    "ticker": q["ticker"],
                    "price": q.get("price"),
                    "market_cap": q.get("market_cap"),
                    "pe_ratio": q.get("pe_ratio"),
                    "dividend_yield": q.get("dividend_yield"),
                    "week52_high": q.get("week52_high"),
                    "week52_low": q.get("week52_low"),
                    "updated_at": updated_at,
                },
            )
    return len(quotes)


def set_meta(key: str, value: str) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO sync_meta (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (key, value),
        )


def get_meta(key: str) -> Optional[str]:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM sync_meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None


def get_all_companies() -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM companies ORDER BY sector, ticker").fetchall()
        return [dict(r) for r in rows]


def get_company(ticker: str) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM companies WHERE ticker = ?", (ticker.upper(),)).fetchone()
        return dict(row) if row else None


def get_all_financials() -> Dict[str, List[Dict[str, Any]]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM financial_statements ORDER BY ticker, fiscal_year ASC"
        ).fetchall()
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        d = dict(r)
        grouped.setdefault(d["ticker"], []).append(d)
    return grouped


def get_company_financials(ticker: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM financial_statements WHERE ticker = ? ORDER BY fiscal_year ASC",
            (ticker.upper(),),
        ).fetchall()
        return [dict(r) for r in rows]


def get_portfolio_holdings() -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM portfolio_holdings ORDER BY ticker ASC"
        ).fetchall()
        return [dict(r) for r in rows]


def upsert_portfolio_holding(
    ticker: str,
    shares: float,
    avg_cost: float,
    notes: Optional[str],
    updated_at: str,
) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO portfolio_holdings (ticker, shares, avg_cost, notes, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(ticker) DO UPDATE SET
                shares = excluded.shares,
                avg_cost = excluded.avg_cost,
                notes = excluded.notes,
                updated_at = excluded.updated_at
            """,
            (ticker.upper(), float(shares), float(avg_cost), notes, updated_at),
        )


def delete_portfolio_holding(ticker: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM portfolio_holdings WHERE ticker = ?",
            (ticker.upper(),),
        )
        return cur.rowcount > 0


def get_watchlist() -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM watchlist ORDER BY added_at DESC, ticker ASC"
        ).fetchall()
        return [dict(r) for r in rows]


def upsert_watchlist_item(
    ticker: str,
    target_price: Optional[float],
    notes: Optional[str],
    added_at: str,
) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO watchlist (ticker, target_price, notes, added_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(ticker) DO UPDATE SET
                target_price = excluded.target_price,
                notes = excluded.notes,
                added_at = excluded.added_at
            """,
            (
                ticker.upper(),
                float(target_price) if target_price is not None else None,
                notes,
                added_at,
            ),
        )


def delete_watchlist_item(ticker: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM watchlist WHERE ticker = ?",
            (ticker.upper(),),
        )
        return cur.rowcount > 0

