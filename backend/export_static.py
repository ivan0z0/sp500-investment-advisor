from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any, Dict

from backend import database as db
from backend.analytics import (
    build_advisor_insights,
    build_sector_summaries,
    compute_company_metrics,
    filter_current_year_quarters,
)

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
DOCS_DIR = BASE_DIR / "docs"
DATA_OUT_DIR = DOCS_DIR / "data"
DETAILS_OUT_DIR = DATA_OUT_DIR / "details"


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"), allow_nan=False)


def export_static_site() -> Dict[str, Any]:
    """
    Export the full S&P 500 dashboard + pre-computed JSON for all companies
    into `docs/` so it runs 100% statically on GitHub Pages (including mobile).
    """
    db.init_db()
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    DATA_OUT_DIR.mkdir(parents=True, exist_ok=True)
    DETAILS_OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Copy frontend assets & inject STATIC_MODE flag into docs/index.html
    index_html = (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")
    index_html = index_html.replace('href="/static/styles.css"', 'href="./styles.css"')
    index_html = index_html.replace(
        '<script src="/static/app.js"></script>',
        '<script>window.STATIC_MODE = true;</script>\n  <script src="./app.js"></script>',
    )
    (DOCS_DIR / "index.html").write_text(index_html, encoding="utf-8")
    shutil.copy2(FRONTEND_DIR / "styles.css", DOCS_DIR / "styles.css")
    shutil.copy2(FRONTEND_DIR / "app.js", DOCS_DIR / "app.js")
    # Disable Jekyll processing on GitHub Pages
    (DOCS_DIR / ".nojekyll").write_text("", encoding="utf-8")

    # 2. Load full enriched dataset from SQLite
    companies_raw = db.get_all_companies()
    all_fin = db.get_all_financials()
    all_q = db.get_all_quarterly_financials()
    metrics_list = [
        compute_company_metrics(c, all_fin.get(c["ticker"], []), all_q.get(c["ticker"], []))
        for c in companies_raw
    ]
    sectors = build_sector_summaries(metrics_list)
    sector_map = {s["sector"]: s for s in sectors}

    insights_map: Dict[str, Dict[str, Any]] = {}
    for cm in metrics_list:
        ins = build_advisor_insights(cm, sector_map.get(cm["sector"]))
        cm["advisor_score"] = ins["advisor_score"]
        cm["advisor_stance"] = ins["stance"]
        insights_map[cm["ticker"]] = ins

    synced = [c for c in metrics_list if c.get("sync_status") == "synced" and c.get("latest_fy") is not None]
    total_mcap = sum(c["market_cap"] for c in metrics_list if c.get("market_cap"))
    total_rev = sum(c["revenue"] for c in synced if c.get("revenue"))
    total_ni = sum(c["net_income"] for c in synced if c.get("net_income"))

    def _top(key: str, limit: int = 6):
        valid = [c for c in synced if c.get(key) is not None]
        if key == "roe":
            valid = [c for c in valid if -1.0 < c[key] < 3.0]
        if key in ("revenue_cagr", "net_income_cagr"):
            valid = [c for c in valid if -0.8 < c[key] < 3.0]
        valid.sort(key=lambda x: x[key], reverse=True)
        return valid[:limit]

    overview_payload = {
        "summary": {
            "total_companies": len(metrics_list),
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
        "sync_status": {"running": False, "phase": "static", "message": "Static GitHub Pages build"},
    }

    # Sort companies by market cap desc by default
    companies_sorted = sorted(
        metrics_list,
        key=lambda x: (x.get("market_cap") is not None, x.get("market_cap") or 0),
        reverse=True,
    )

    _write_json(DATA_OUT_DIR / "overview.json", overview_payload)
    _write_json(DATA_OUT_DIR / "companies.json", {"total": len(companies_sorted), "companies": companies_sorted})

    # 3. Export per-company 3-year detail JSON files
    by_sector: Dict[str, list] = {}
    for cm in companies_sorted:
        if cm.get("latest_fy") is not None:
            by_sector.setdefault(cm["sector"], []).append(cm)

    for cm in companies_sorted:
        tk = cm["ticker"]
        stmts = sorted(all_fin.get(tk, []), key=lambda s: s["fiscal_year"])
        last_3 = stmts[-3:] if len(stmts) >= 3 else stmts
        q_stmts = sorted(all_q.get(tk, []), key=lambda q: q["period_end"])
        current_yr_q = filter_current_year_quarters(stmts, q_stmts)
        peers = [p for p in by_sector.get(cm["sector"], []) if p["ticker"] != tk][:6]

        detail_payload = {
            "company": cm,
            "advisor": insights_map[tk],
            "sector_benchmark": sector_map.get(cm["sector"]),
            "statements_3y": last_3,
            "statements_all": stmts,
            "quarterly_current_year": current_yr_q,
            "quarterly_recent": q_stmts[-4:],
            "peers": peers,
        }
        _write_json(DETAILS_OUT_DIR / f"{tk}.json", detail_payload)

    return {
        "companies_exported": len(companies_sorted),
        "synced_companies": len(synced),
        "output_dir": str(DOCS_DIR),
    }


if __name__ == "__main__":
    res = export_static_site()
    print(f"[Export] Static GitHub Pages build complete: {res}")
