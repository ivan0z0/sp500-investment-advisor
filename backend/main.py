from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend import database as db
from backend.analytics import (
    build_advisor_insights,
    build_sector_summaries,
    compute_company_metrics,
    compute_portfolio_analytics,
    filter_current_year_quarters,
)
from backend.sync import sync_manager, sync_single_company

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(
    title="S&P 500 Personal Investment Advisor API",
    description="Official SEC EDGAR 10-K 3-year financial statements + Yahoo Finance market data grouped by GICS sector.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    db.init_db()


def _load_enriched_dataset() -> Dict[str, Any]:
    companies = db.get_all_companies()
    all_fin = db.get_all_financials()
    all_q = db.get_all_quarterly_financials()
    metrics_list = [
        compute_company_metrics(c, all_fin.get(c["ticker"], []), all_q.get(c["ticker"], []))
        for c in companies
    ]
    sectors = build_sector_summaries(metrics_list)
    sector_map = {s["sector"]: s for s in sectors}

    for cm in metrics_list:
        insights = build_advisor_insights(cm, sector_map.get(cm["sector"]))
        cm["advisor_score"] = insights["advisor_score"]
        cm["advisor_stance"] = insights["stance"]

    return {
        "companies": metrics_list,
        "sectors": sectors,
        "sector_map": sector_map,
    }


@app.get("/api/overview")
def get_overview() -> Dict[str, Any]:
    data = _load_enriched_dataset()
    companies = data["companies"]
    sectors = data["sectors"]
    synced = [c for c in companies if c.get("sync_status") == "synced" and c.get("latest_fy") is not None]

    total_mcap = sum(c["market_cap"] for c in companies if c.get("market_cap"))
    total_rev = sum(c["revenue"] for c in synced if c.get("revenue"))
    total_ni = sum(c["net_income"] for c in synced if c.get("net_income"))

    def _top(key: str, limit: int = 8) -> List[Dict[str, Any]]:
        valid = [c for c in synced if c.get(key) is not None]
        # Filter extreme outliers for ROE/CAGR display sanity
        if key == "roe":
            valid = [c for c in valid if -1.0 < c[key] < 3.0]
        if key in ("revenue_cagr", "net_income_cagr"):
            valid = [c for c in valid if -0.8 < c[key] < 3.0]
        valid.sort(key=lambda x: x[key], reverse=True)
        return valid[:limit]

    return {
        "summary": {
            "total_companies": len(companies),
            "synced_companies": len(synced),
            "sector_count": len(sectors),
            "total_market_cap": total_mcap or None,
            "total_revenue": total_rev or None,
            "total_net_income": total_ni or None,
            "last_sync_at": db.get_meta("last_sync_at"),
        },
        "sectors": sectors,
        "leaders": {
            "top_revenue_growth": _top("revenue_cagr", 6),
            "top_net_margin": _top("net_margin", 6),
            "top_roe": _top("roe", 6),
            "top_advisor_score": _top("advisor_score", 6),
        },
        "sync_status": sync_manager.get_status(),
    }


@app.get("/api/sectors")
def get_sectors() -> Dict[str, Any]:
    data = _load_enriched_dataset()
    return {"sectors": data["sectors"]}


@app.get("/api/companies")
def get_companies(
    sector: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    synced_only: bool = Query(default=False),
    sort_by: str = Query(default="market_cap"),
    sort_dir: str = Query(default="desc"),
) -> Dict[str, Any]:
    data = _load_enriched_dataset()
    items = data["companies"]

    if sector and sector.lower() != "all":
        items = [c for c in items if c["sector"].lower() == sector.lower()]
    if synced_only:
        items = [c for c in items if c.get("sync_status") == "synced" and c.get("latest_fy") is not None]
    if search:
        q = search.strip().lower()
        items = [
            c
            for c in items
            if q in c["ticker"].lower()
            or q in c["name"].lower()
            or q in (c.get("sub_industry") or "").lower()
        ]

    allowed_sort = {
        "ticker",
        "name",
        "sector",
        "price",
        "market_cap",
        "enterprise_value",
        "pe_ratio",
        "ps_ratio",
        "pb_ratio",
        "p_fcf_ratio",
        "ev_ebitda",
        "ev_revenue",
        "fcf_yield",
        "revenue",
        "net_income",
        "revenue_cagr",
        "net_income_cagr",
        "gross_margin",
        "operating_margin",
        "net_margin",
        "roe",
        "roa",
        "free_cash_flow",
        "advisor_score",
    }
    key = sort_by if sort_by in allowed_sort else "market_cap"
    reverse = sort_dir.lower() != "asc"

    def _sort_key(item: Dict[str, Any]) -> Any:
        val = item.get(key)
        if isinstance(val, str):
            return (0, val.lower())
        if val is None:
            return (1, 0.0)
        return (0, -val if reverse else val)

    if key in ("ticker", "name", "sector"):
        items.sort(key=lambda x: (x.get(key) or "").lower(), reverse=reverse)
    else:
        items.sort(key=_sort_key)

    return {"total": len(items), "companies": items}


@app.get("/api/companies/{ticker}")
def get_company_detail(ticker: str) -> Dict[str, Any]:
    comp = db.get_company(ticker.upper())
    if not comp:
        raise HTTPException(status_code=404, detail=f"Company {ticker} not found")

    statements = db.get_company_financials(comp["ticker"])
    q_statements = db.get_company_quarterly_financials(comp["ticker"])
    metrics = compute_company_metrics(comp, statements, q_statements)

    # Sector benchmark
    data = _load_enriched_dataset()
    sector_benchmark = data["sector_map"].get(comp["sector"])
    insights = build_advisor_insights(metrics, sector_benchmark)

    # Sector peers (top 6 by market cap in same sector)
    peers = [
        c
        for c in data["companies"]
        if c["sector"] == comp["sector"] and c["ticker"] != comp["ticker"] and c.get("latest_fy") is not None
    ]
    peers.sort(key=lambda x: (x.get("market_cap") or 0, x.get("revenue") or 0), reverse=True)

    # Keep latest 3 fiscal years for primary 3Y statement tables + current-year 10-Q quarters
    ordered_stmts = sorted(statements, key=lambda s: s["fiscal_year"])
    last_3_stmts = ordered_stmts[-3:] if len(ordered_stmts) >= 3 else ordered_stmts
    ordered_q = sorted(q_statements, key=lambda q: q["period_end"])
    current_yr_q = filter_current_year_quarters(ordered_stmts, ordered_q)

    return {
        "company": metrics,
        "advisor": insights,
        "sector_benchmark": sector_benchmark,
        "statements_3y": last_3_stmts,
        "statements_all": ordered_stmts,
        "quarterly_current_year": current_yr_q,
        "quarterly_recent": ordered_q[-4:],
        "peers": peers[:6],
    }


class SyncRequest(BaseModel):
    mode: str = "full"  # "constituents", "top_per_sector", "full", "quotes"
    limit_per_sector: Optional[int] = None
    include_quotes: bool = True
    force: bool = False


@app.post("/api/sync/start")
def start_sync(req: SyncRequest) -> Dict[str, Any]:
    limit = req.limit_per_sector
    if req.mode == "top_per_sector" and limit is None:
        limit = 5
    started = sync_manager.start_background_sync(
        mode="full" if req.mode == "top_per_sector" else req.mode,
        limit_per_sector=limit,
        include_quotes=req.include_quotes,
        force=req.force,
    )
    return {
        "started": started,
        "status": sync_manager.get_status(),
    }


@app.post("/api/sync/company/{ticker}")
def sync_one(ticker: str) -> Dict[str, Any]:
    try:
        res = sync_single_company(ticker.upper())
        return {"ok": True, "result": res}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/sync/status")
def get_sync_status() -> Dict[str, Any]:
    return sync_manager.get_status()


# -------------------- Personal Portfolio & Watchlist --------------------
class PortfolioHoldingRequest(BaseModel):
    ticker: str
    shares: float
    avg_cost: float
    notes: Optional[str] = None


class WatchlistItemRequest(BaseModel):
    ticker: str
    target_price: Optional[float] = None
    notes: Optional[str] = None


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@app.get("/api/portfolio")
def get_portfolio() -> Dict[str, Any]:
    data = _load_enriched_dataset()
    company_map = {c["ticker"]: c for c in data["companies"]}
    holdings = db.get_portfolio_holdings()
    return compute_portfolio_analytics(holdings, company_map)


@app.post("/api/portfolio")
def upsert_portfolio(req: PortfolioHoldingRequest) -> Dict[str, Any]:
    tk = req.ticker.strip().upper()
    if not db.get_company(tk):
        raise HTTPException(status_code=404, detail=f"Ticker {tk} is not in the S&P 500 database")
    if req.shares <= 0 or req.avg_cost < 0:
        raise HTTPException(status_code=400, detail="Shares must be > 0 and average cost >= 0")
    db.upsert_portfolio_holding(tk, req.shares, req.avg_cost, req.notes, _utc_now())
    return get_portfolio()


@app.delete("/api/portfolio/{ticker}")
def remove_portfolio(ticker: str) -> Dict[str, Any]:
    db.delete_portfolio_holding(ticker.strip().upper())
    return get_portfolio()


@app.get("/api/watchlist")
def get_watchlist() -> Dict[str, Any]:
    data = _load_enriched_dataset()
    company_map = {c["ticker"]: c for c in data["companies"]}
    raw_items = db.get_watchlist()
    enriched: List[Dict[str, Any]] = []
    for item in raw_items:
        tk = item["ticker"]
        cm = company_map.get(tk) or {}
        price = cm.get("price")
        target = item.get("target_price")
        distance_to_target = None
        if price is not None and target is not None and price > 0:
            distance_to_target = (target - price) / price
        enriched.append(
            {
                "ticker": tk,
                "name": cm.get("name", tk),
                "sector": cm.get("sector", "Unknown"),
                "price": price,
                "market_cap": cm.get("market_cap"),
                "target_price": target,
                "distance_to_target": distance_to_target,
                "notes": item.get("notes"),
                "added_at": item.get("added_at"),
                "pe_ratio": cm.get("pe_ratio"),
                "ev_ebitda": cm.get("ev_ebitda"),
                "ps_ratio": cm.get("ps_ratio"),
                "p_fcf_ratio": cm.get("p_fcf_ratio"),
                "fcf_yield": cm.get("fcf_yield"),
                "revenue_cagr": cm.get("revenue_cagr"),
                "net_margin": cm.get("net_margin"),
                "roe": cm.get("roe"),
                "advisor_score": cm.get("advisor_score"),
                "advisor_stance": cm.get("advisor_stance"),
            }
        )
    return {"items": enriched, "count": len(enriched)}


@app.post("/api/watchlist")
def upsert_watchlist(req: WatchlistItemRequest) -> Dict[str, Any]:
    tk = req.ticker.strip().upper()
    if not db.get_company(tk):
        raise HTTPException(status_code=404, detail=f"Ticker {tk} is not in the S&P 500 database")
    db.upsert_watchlist_item(tk, req.target_price, req.notes, _utc_now())
    return get_watchlist()


@app.delete("/api/watchlist/{ticker}")
def remove_watchlist(ticker: str) -> Dict[str, Any]:
    db.delete_watchlist_item(ticker.strip().upper())
    return get_watchlist()


# Serve Frontend SPA
if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend not built yet")
    return FileResponse(str(index_path))
