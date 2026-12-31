from __future__ import annotations

import argparse
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from backend import database as db
from backend.market_data import fetch_sp500_constituents, fetch_yahoo_quotes_batch
from backend.sec_edgar import (
    SEC_HEADERS,
    fetch_company_all_financials_from_sec,
    fetch_sec_ticker_to_cik,
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class SyncManager:
    """Thread-safe background sync manager for SEC EDGAR + Yahoo Finance."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._running = False
        self._state: Dict[str, Any] = {
            "running": False,
            "phase": "idle",
            "message": "Ready",
            "total": 0,
            "completed": 0,
            "errors": 0,
            "started_at": None,
            "finished_at": None,
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def _update(self, **kwargs: Any) -> None:
        with self._lock:
            self._state.update(kwargs)

    def start_background_sync(
        self,
        mode: str = "full",
        limit_per_sector: Optional[int] = None,
        include_quotes: bool = True,
        force: bool = False,
    ) -> bool:
        with self._lock:
            if self._running:
                return False
            self._running = True
            self._state = {
                "running": True,
                "phase": "starting",
                "message": "Initializing S&P 500 sync...",
                "total": 0,
                "completed": 0,
                "errors": 0,
                "started_at": _utc_now(),
                "finished_at": None,
            }

        thread = threading.Thread(
            target=self._run_sync,
            kwargs={
                "mode": mode,
                "limit_per_sector": limit_per_sector,
                "include_quotes": include_quotes,
                "force": force,
            },
            daemon=True,
        )
        thread.start()
        return True

    def _run_sync(
        self,
        mode: str = "full",
        limit_per_sector: Optional[int] = None,
        include_quotes: bool = True,
        force: bool = False,
    ) -> None:
        try:
            db.init_db()
            self.sync_constituents()
            if mode == "constituents":
                self._update(phase="done", message="Constituent list synced.", finished_at=_utc_now())
                return

            companies = db.get_all_companies()
            if limit_per_sector:
                selected: List[Dict[str, Any]] = []
                counts: Dict[str, int] = {}
                for c in companies:
                    sec = c["sector"]
                    if counts.get(sec, 0) < limit_per_sector:
                        selected.append(c)
                        counts[sec] = counts.get(sec, 0) + 1
                targets = selected
            else:
                targets = companies

            if not force:
                sec_targets = [c for c in targets if c.get("sync_status") != "synced"]
            else:
                sec_targets = targets

            if mode != "quotes":
                self.sync_sec_financials(sec_targets)

            if include_quotes or mode == "quotes":
                quote_tickers = [c["ticker"] for c in targets]
                self.sync_yahoo_quotes(quote_tickers)

            db.set_meta("last_sync_at", _utc_now())
            self._update(
                phase="done",
                message="Sync completed successfully.",
                finished_at=_utc_now(),
            )
        except Exception as exc:
            self._update(
                phase="error",
                message=f"Sync failed: {exc}",
                finished_at=_utc_now(),
            )
        finally:
            with self._lock:
                self._running = False
                self._state["running"] = False

    def sync_constituents(self) -> int:
        self._update(phase="constituents", message="Fetching S&P 500 list & SEC CIK mappings...")
        sec_map = fetch_sec_ticker_to_cik()
        records = fetch_sp500_constituents(sec_cik_map=sec_map)
        count = db.upsert_companies(records)
        db.set_meta("constituents_updated_at", _utc_now())
        return count

    def sync_sec_financials(self, companies: List[Dict[str, Any]]) -> None:
        total = len(companies)
        self._update(
            phase="sec_edgar",
            message=f"Fetching official SEC EDGAR 10-K filings (0/{total})...",
            total=total,
            completed=0,
            errors=0,
        )
        if total == 0:
            return

        completed = 0
        errors = 0
        with httpx.Client(headers=SEC_HEADERS, timeout=25.0) as client:
            for comp in companies:
                ticker = comp["ticker"]
                cik = comp.get("cik")
                t0 = time.monotonic()
                try:
                    if not cik:
                        raise ValueError("Missing SEC CIK")
                    stmts, q_stmts = fetch_company_all_financials_from_sec(
                        cik, client=client, years_limit=4, quarters_limit=8
                    )
                    if not stmts:
                        raise ValueError("No annual 10-K XBRL facts found")
                    db.upsert_financial_statements(ticker, stmts, _utc_now())
                    if q_stmts:
                        db.upsert_quarterly_statements(ticker, q_stmts)
                except Exception as exc:
                    errors += 1
                    db.mark_company_error(ticker, str(exc))

                completed += 1
                self._update(
                    completed=completed,
                    errors=errors,
                    message=f"Synced SEC EDGAR 10-K: {ticker} ({completed}/{total})",
                )
                # Respect SEC EDGAR fair-access rate limit (max 10 req/sec -> target ~6.5 req/sec)
                elapsed = time.monotonic() - t0
                if elapsed < 0.15:
                    time.sleep(0.15 - elapsed)

    def sync_yahoo_quotes(self, tickers: List[str], batch_size: int = 25) -> int:
        total = len(tickers)
        self._update(
            phase="yahoo_finance",
            message=f"Fetching Yahoo Finance prices & market caps (0/{total})...",
            total=total,
            completed=0,
        )
        updated = 0
        for i in range(0, total, batch_size):
            chunk = tickers[i : i + batch_size]
            quotes = fetch_yahoo_quotes_batch(chunk)
            updated += db.update_market_quotes(quotes, _utc_now())
            done = min(i + batch_size, total)
            self._update(
                completed=done,
                message=f"Fetched Yahoo Finance quotes ({done}/{total})",
            )
            time.sleep(0.2)
        return updated


def sync_single_company(ticker: str) -> Dict[str, Any]:
    """Synchronously fetch SEC EDGAR 3Y statements + Yahoo quote for one company."""
    db.init_db()
    comp = db.get_company(ticker)
    if not comp:
        raise ValueError(f"Unknown S&P 500 ticker: {ticker}")

    cik = comp.get("cik")
    if not cik:
        sec_map = fetch_sec_ticker_to_cik()
        cik = sec_map.get(ticker.upper()) or sec_map.get(ticker.upper().replace(".", "-"))
    if not cik:
        raise ValueError(f"No SEC CIK found for {ticker}")

    stmts, q_stmts = fetch_company_all_financials_from_sec(cik, years_limit=4, quarters_limit=8)
    if stmts:
        db.upsert_financial_statements(comp["ticker"], stmts, _utc_now())
    if q_stmts:
        db.upsert_quarterly_statements(comp["ticker"], q_stmts)
    quotes = fetch_yahoo_quotes_batch([comp["ticker"]])
    if quotes:
        db.update_market_quotes(quotes, _utc_now())
    return {
        "ticker": comp["ticker"],
        "statements_synced": len(stmts),
        "quarterly_synced": len(q_stmts),
        "quote_updated": bool(quotes),
    }


sync_manager = SyncManager()


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync S&P 500 SEC EDGAR & Yahoo Finance data")
    parser.add_argument("--limit-per-sector", type=int, default=None, help="Sync N companies per sector")
    parser.add_argument("--all", action="store_true", help="Sync all S&P 500 companies")
    parser.add_argument("--no-quotes", action="store_true", help="Skip Yahoo Finance quotes")
    parser.add_argument("--force", action="store_true", help="Re-fetch already synced companies")
    args = parser.parse_args()

    db.init_db()
    mgr = SyncManager()
    limit = None if args.all else args.limit_per_sector
    print(f"[Sync] Starting S&P 500 sync (limit_per_sector={limit}, quotes={not args.no_quotes})...")
    mgr._run_sync(
        mode="full",
        limit_per_sector=limit,
        include_quotes=not args.no_quotes,
        force=args.force,
    )
    print(f"[Sync] Done: {mgr.get_status()}")


if __name__ == "__main__":
    main()
