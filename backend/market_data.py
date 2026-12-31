from __future__ import annotations

import csv
import io
import math
from typing import Any, Dict, List, Optional

import httpx
from bs4 import BeautifulSoup

WIKIPEDIA_SP500_URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
GITHUB_SP500_CSV_URL = (
    "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
)

HEADERS = {
    "User-Agent": "PersonalInvestmentAdvisorDashboard/1.0 (advisor@local-dashboard.app)",
}


def fetch_sp500_constituents(sec_cik_map: Optional[Dict[str, str]] = None) -> List[Dict[str, Any]]:
    """
    Fetch the official S&P 500 constituent list with GICS Sectors.
    Tries Wikipedia first (includes CIK, Headquarters, Founded, Sub-Industry),
    with automatic fallback to GitHub datasets/s-and-p-500-companies CSV.
    """
    sec_cik_map = sec_cik_map or {}
    records: List[Dict[str, Any]] = []

    with httpx.Client(headers=HEADERS, timeout=25.0, follow_redirects=True) as client:
        try:
            resp = client.get(WIKIPEDIA_SP500_URL)
            resp.raise_for_status()
            soup = BeautifulSoup(resp.text, "html.parser")
            table = soup.find("table", {"id": "constituents"})
            if table:
                rows = table.find_all("tr")[1:]
                for row in rows:
                    cols = [c.get_text(" ", strip=True) for c in row.find_all("td")]
                    if len(cols) < 4:
                        continue
                    ticker = cols[0].strip().upper()
                    name = cols[1].strip()
                    sector = cols[2].strip()
                    sub_industry = cols[3].strip() if len(cols) > 3 else None
                    hq = cols[4].strip() if len(cols) > 4 else None
                    cik_raw = cols[6].strip() if len(cols) > 6 else ""
                    founded = cols[7].strip() if len(cols) > 7 else None

                    cik: Optional[str] = None
                    if cik_raw.isdigit():
                        cik = cik_raw.zfill(10)
                    if not cik:
                        cik = sec_cik_map.get(ticker) or sec_cik_map.get(ticker.replace(".", "-"))

                    records.append(
                        {
                            "ticker": ticker,
                            "cik": cik,
                            "name": name,
                            "sector": sector,
                            "sub_industry": sub_industry,
                            "headquarters": hq,
                            "founded": founded,
                        }
                    )
        except Exception:
            records = []

        if len(records) < 400:
            resp = client.get(GITHUB_SP500_CSV_URL)
            resp.raise_for_status()
            reader = csv.DictReader(io.StringIO(resp.text))
            records = []
            for row in reader:
                ticker = (row.get("Symbol") or "").strip().upper()
                if not ticker:
                    continue
                cik_raw = (row.get("CIK") or "").strip()
                cik = cik_raw.zfill(10) if cik_raw.isdigit() else None
                if not cik:
                    cik = sec_cik_map.get(ticker) or sec_cik_map.get(ticker.replace(".", "-"))
                records.append(
                    {
                        "ticker": ticker,
                        "cik": cik,
                        "name": (row.get("Security") or ticker).strip(),
                        "sector": (row.get("GICS Sector") or "Unknown").strip(),
                        "sub_industry": (row.get("GICS Sub-Industry") or "").strip() or None,
                        "headquarters": (row.get("Headquarters Location") or "").strip() or None,
                        "founded": (row.get("Founded") or "").strip() or None,
                    }
                )

    return records


def _clean_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return f
    except (TypeError, ValueError):
        return None


def fetch_yahoo_quotes_batch(tickers: List[str]) -> List[Dict[str, Any]]:
    """
    Fetch current price, market cap, P/E, dividend yield, and 52W range from Yahoo Finance.
    Uses yfinance Ticker objects cleanly with dot->dash normalization (e.g., BRK.B -> BRK-B).
    """
    import yfinance as yf

    results: List[Dict[str, Any]] = []
    if not tickers:
        return results

    yf_map = {t.replace(".", "-"): t for t in tickers}
    yf_symbols = list(yf_map.keys())

    # Batch fetch fast_info / info via yf.Tickers
    try:
        batch = yf.Tickers(" ".join(yf_symbols))
        for yf_sym, orig_ticker in yf_map.items():
            tk = batch.tickers.get(yf_sym)
            if tk is None:
                continue
            price = None
            market_cap = None
            pe_ratio = None
            div_yield = None
            w52_high = None
            w52_low = None
            try:
                fi = tk.fast_info
                price = _clean_float(getattr(fi, "last_price", None))
                market_cap = _clean_float(getattr(fi, "market_cap", None))
                w52_high = _clean_float(getattr(fi, "year_high", None))
                w52_low = _clean_float(getattr(fi, "year_low", None))
            except Exception:
                pass

            # Only fall back to slower .info if fast_info missed price/market_cap
            if price is None or market_cap is None:
                try:
                    info = tk.info or {}
                    price = price or _clean_float(info.get("currentPrice") or info.get("regularMarketPrice"))
                    market_cap = market_cap or _clean_float(info.get("marketCap"))
                    pe_ratio = _clean_float(info.get("trailingPE"))
                    div_yield = _clean_float(info.get("dividendYield"))
                    w52_high = w52_high or _clean_float(info.get("fiftyTwoWeekHigh"))
                    w52_low = w52_low or _clean_float(info.get("fiftyTwoWeekLow"))
                except Exception:
                    pass

            if price is not None or market_cap is not None:
                results.append(
                    {
                        "ticker": orig_ticker,
                        "price": price,
                        "market_cap": market_cap,
                        "pe_ratio": pe_ratio,
                        "dividend_yield": div_yield,
                        "week52_high": w52_high,
                        "week52_low": w52_low,
                    }
                )
    except Exception:
        pass

    return results
