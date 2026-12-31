from __future__ import annotations

from datetime import datetime
import statistics
from typing import Any, Dict, List, Optional


def _safe_div(num: Optional[float], den: Optional[float]) -> Optional[float]:
    if num is None or den is None or den == 0:
        return None
    return num / den


def _calc_cagr(first: Optional[float], last: Optional[float], years: int) -> Optional[float]:
    if first is None or last is None or years <= 0:
        return None
    if first <= 0 or last <= 0:
        return None
    try:
        return (last / first) ** (1.0 / years) - 1.0
    except Exception:
        return None


def _median(values: List[Optional[float]]) -> Optional[float]:
    clean = [v for v in values if v is not None]
    if not clean:
        return None
    return float(statistics.median(clean))


def _days_between(d1: Optional[str], d2: Optional[str]) -> Optional[int]:
    if not d1 or not d2:
        return None
    try:
        t1 = datetime.strptime(d1[:10], "%Y-%m-%d")
        t2 = datetime.strptime(d2[:10], "%Y-%m-%d")
        return (t2 - t1).days
    except ValueError:
        return None


def filter_current_year_quarters(
    annual_statements: List[Dict[str, Any]],
    quarterly_statements: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Return 10-Q quarterly statements published after the latest annual 10-K period_end
    (i.e. current fiscal year Q1/Q2/Q3).
    """
    if not quarterly_statements:
        return []
    ordered_q = sorted(quarterly_statements, key=lambda q: q["period_end"])
    if not annual_statements:
        return ordered_q[-3:]
    latest_annual_end = max(
        (s.get("period_end") or "" for s in annual_statements),
        default="",
    )
    if not latest_annual_end:
        return ordered_q[-3:]
    after = [q for q in ordered_q if (q.get("period_end") or "") > latest_annual_end]
    return after[-3:]


def compute_company_metrics(
    company: Dict[str, Any],
    statements: List[Dict[str, Any]],
    quarterly_statements: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Compute 3-year Growth & Profitability metrics + Balance Sheet & Cash Flow ratios
    for a single company from its official SEC EDGAR annual statements.
    """
    # Use the latest 3 fiscal years for 3-year analysis (and up to 4 if available for CAGR)
    ordered = sorted(statements, key=lambda s: s["fiscal_year"])
    last_3 = ordered[-3:] if len(ordered) >= 3 else ordered
    latest = last_3[-1] if last_3 else None
    prev = last_3[-2] if len(last_3) >= 2 else None
    oldest_3 = last_3[0] if len(last_3) >= 2 else None

    rev_cagr = None
    ni_cagr = None
    opinc_cagr = None
    cagr_span = 0

    if latest and oldest_3 and latest["fiscal_year"] > oldest_3["fiscal_year"]:
        cagr_span = latest["fiscal_year"] - oldest_3["fiscal_year"]
        rev_cagr = _calc_cagr(oldest_3.get("revenue"), latest.get("revenue"), cagr_span)
        ni_cagr = _calc_cagr(oldest_3.get("net_income"), latest.get("net_income"), cagr_span)
        opinc_cagr = _calc_cagr(
            oldest_3.get("operating_income"), latest.get("operating_income"), cagr_span
        )

    rev_yoy = None
    ni_yoy = None
    if latest and prev:
        if prev.get("revenue") and prev["revenue"] > 0 and latest.get("revenue") is not None:
            rev_yoy = (latest["revenue"] - prev["revenue"]) / abs(prev["revenue"])
        if prev.get("net_income") and prev["net_income"] != 0 and latest.get("net_income") is not None:
            ni_yoy = (latest["net_income"] - prev["net_income"]) / abs(prev["net_income"])

    # Latest FY profitability ratios
    gross_margin = _safe_div(latest.get("gross_profit"), latest.get("revenue")) if latest else None
    operating_margin = _safe_div(latest.get("operating_income"), latest.get("revenue")) if latest else None
    net_margin = _safe_div(latest.get("net_income"), latest.get("revenue")) if latest else None

    # ROE & ROA (filter negative equity for ROE to avoid misleading signs)
    roe = None
    roa = None
    if latest:
        eq = latest.get("stockholders_equity")
        if eq is not None and eq > 0 and latest.get("net_income") is not None:
            roe = latest["net_income"] / eq
        assets = latest.get("total_assets")
        if assets is not None and assets > 0 and latest.get("net_income") is not None:
            roa = latest["net_income"] / assets

    # 3-Year Average Margins & Returns
    avg_gross_margin = _median([_safe_div(s.get("gross_profit"), s.get("revenue")) for s in last_3])
    avg_operating_margin = _median([_safe_div(s.get("operating_income"), s.get("revenue")) for s in last_3])
    avg_net_margin = _median([_safe_div(s.get("net_income"), s.get("revenue")) for s in last_3])
    avg_roe = _median(
        [
            _safe_div(s.get("net_income"), s.get("stockholders_equity"))
            for s in last_3
            if (s.get("stockholders_equity") or 0) > 0
        ]
    )
    avg_roa = _median(
        [
            _safe_div(s.get("net_income"), s.get("total_assets"))
            for s in last_3
            if (s.get("total_assets") or 0) > 0
        ]
    )

    # Balance Sheet & Cash Flow ratios
    debt_to_equity = None
    current_ratio = None
    fcf_margin = None
    ocf_to_ni = None
    if latest:
        eq = latest.get("stockholders_equity")
        if eq is not None and eq > 0 and latest.get("total_debt") is not None:
            debt_to_equity = latest["total_debt"] / eq
        current_ratio = _safe_div(latest.get("current_assets"), latest.get("current_liabilities"))
        fcf_margin = _safe_div(latest.get("free_cash_flow"), latest.get("revenue"))
        if latest.get("net_income") and latest["net_income"] > 0 and latest.get("operating_cash_flow") is not None:
            ocf_to_ni = latest["operating_cash_flow"] / latest["net_income"]

    # Valuation Multiples (combining Yahoo Finance Market Cap + Official SEC EDGAR 10-K Fundamentals)
    mcap = company.get("market_cap")
    pe_ratio = company.get("pe_ratio")
    if pe_ratio is None and mcap and latest and latest.get("net_income"):
        if latest["net_income"] > 0:
            pe_ratio = mcap / latest["net_income"]

    ps_ratio = None
    pb_ratio = None
    p_fcf_ratio = None
    enterprise_value = None
    ev_ebitda = None
    ev_revenue = None
    fcf_yield = None
    earnings_yield = None

    if mcap and mcap > 0 and latest:
        rev = latest.get("revenue")
        eq = latest.get("stockholders_equity")
        fcf_val = latest.get("free_cash_flow")
        ni_val = latest.get("net_income")
        ebitda_val = latest.get("ebitda")
        debt_val = latest.get("total_debt") or 0.0
        cash_val = latest.get("cash_and_equivalents") or 0.0

        enterprise_value = mcap + debt_val - cash_val
        if rev and rev > 0:
            ps_ratio = mcap / rev
            if enterprise_value > 0:
                ev_revenue = enterprise_value / rev
        if eq and eq > 0:
            pb_ratio = mcap / eq
        if fcf_val is not None:
            fcf_yield = fcf_val / mcap
            if fcf_val > 0:
                p_fcf_ratio = mcap / fcf_val
        if ni_val is not None:
            earnings_yield = ni_val / mcap
        if ebitda_val and ebitda_val > 0 and enterprise_value > 0:
            ev_ebitda = enterprise_value / ebitda_val

    # Margin trend (latest vs oldest in 3Y window)
    margin_trend = None
    if latest and oldest_3:
        m_last = _safe_div(latest.get("net_income"), latest.get("revenue"))
        m_first = _safe_div(oldest_3.get("net_income"), oldest_3.get("revenue"))
        if m_last is not None and m_first is not None:
            margin_trend = m_last - m_first

    # Current-Year Quarterly 10-Q Momentum
    q_list = sorted(quarterly_statements or [], key=lambda q: q["period_end"])
    current_yr_q = filter_current_year_quarters(ordered, q_list)
    latest_q = current_yr_q[-1] if current_yr_q else (q_list[-1] if q_list else None)

    latest_q_label = None
    latest_q_end = None
    latest_q_rev = None
    latest_q_ni = None
    latest_q_gm = None
    latest_q_om = None
    latest_q_nm = None
    latest_q_fcf = None
    q_rev_yoy = None
    q_ni_yoy = None
    q_margin_delta = None

    if latest_q:
        latest_q_label = f"{latest_q.get('fiscal_quarter', 'Q')} {latest_q.get('fiscal_year', '')}".strip()
        latest_q_end = latest_q.get("period_end")
        latest_q_rev = latest_q.get("revenue")
        latest_q_ni = latest_q.get("net_income")
        latest_q_gm = _safe_div(latest_q.get("gross_profit"), latest_q_rev)
        latest_q_om = _safe_div(latest_q.get("operating_income"), latest_q_rev)
        latest_q_nm = _safe_div(latest_q_ni, latest_q_rev)
        latest_q_fcf = latest_q.get("free_cash_flow")
        if latest_q_nm is not None and net_margin is not None:
            q_margin_delta = latest_q_nm - net_margin

        # Find prior-year same quarter (~365 days earlier) for YoY comparison
        prior_same_q = None
        for cand in q_list:
            days = _days_between(cand.get("period_end"), latest_q_end)
            if days is not None and 330 <= days <= 400:
                prior_same_q = cand
                break
        if prior_same_q:
            if prior_same_q.get("revenue") and prior_same_q["revenue"] > 0 and latest_q_rev is not None:
                q_rev_yoy = (latest_q_rev - prior_same_q["revenue"]) / abs(prior_same_q["revenue"])
            if prior_same_q.get("net_income") and prior_same_q["net_income"] != 0 and latest_q_ni is not None:
                q_ni_yoy = (latest_q_ni - prior_same_q["net_income"]) / abs(prior_same_q["net_income"])

    return {
        "ticker": company["ticker"],
        "cik": company.get("cik"),
        "name": company["name"],
        "sector": company["sector"],
        "sub_industry": company.get("sub_industry"),
        "headquarters": company.get("headquarters"),
        "price": company.get("price"),
        "market_cap": company.get("market_cap"),
        "enterprise_value": enterprise_value,
        "pe_ratio": pe_ratio,
        "ps_ratio": ps_ratio,
        "pb_ratio": pb_ratio,
        "p_fcf_ratio": p_fcf_ratio,
        "ev_ebitda": ev_ebitda,
        "ev_revenue": ev_revenue,
        "fcf_yield": fcf_yield,
        "earnings_yield": earnings_yield,
        "dividend_yield": company.get("dividend_yield"),
        "week52_high": company.get("week52_high"),
        "week52_low": company.get("week52_low"),
        "sync_status": company.get("sync_status", "pending"),
        "financials_updated_at": company.get("financials_updated_at"),
        "latest_fy": latest["fiscal_year"] if latest else None,
        "years_available": len(last_3),
        "cagr_span_years": cagr_span,
        # Latest headline figures
        "revenue": latest.get("revenue") if latest else None,
        "gross_profit": latest.get("gross_profit") if latest else None,
        "operating_income": latest.get("operating_income") if latest else None,
        "net_income": latest.get("net_income") if latest else None,
        "total_assets": latest.get("total_assets") if latest else None,
        "total_liabilities": latest.get("total_liabilities") if latest else None,
        "stockholders_equity": latest.get("stockholders_equity") if latest else None,
        "cash_and_equivalents": latest.get("cash_and_equivalents") if latest else None,
        "total_debt": latest.get("total_debt") if latest else None,
        "operating_cash_flow": latest.get("operating_cash_flow") if latest else None,
        "free_cash_flow": latest.get("free_cash_flow") if latest else None,
        # Growth & Profitability
        "revenue_cagr": rev_cagr,
        "net_income_cagr": ni_cagr,
        "operating_income_cagr": opinc_cagr,
        "revenue_yoy": rev_yoy,
        "net_income_yoy": ni_yoy,
        "gross_margin": gross_margin,
        "operating_margin": operating_margin,
        "net_margin": net_margin,
        "roe": roe,
        "roa": roa,
        "avg_gross_margin_3y": avg_gross_margin,
        "avg_operating_margin_3y": avg_operating_margin,
        "avg_net_margin_3y": avg_net_margin,
        "avg_roe_3y": avg_roe,
        "avg_roa_3y": avg_roa,
        "margin_trend_3y": margin_trend,
        # Balance sheet & Cash flow quality
        "debt_to_equity": debt_to_equity,
        "current_ratio": current_ratio,
        "fcf_margin": fcf_margin,
        "ocf_to_net_income": ocf_to_ni,
        # Current-Year Quarterly 10-Q Momentum
        "current_year_quarters_count": len(current_yr_q),
        "latest_quarter_label": latest_q_label,
        "latest_quarter_end": latest_q_end,
        "latest_quarter_revenue": latest_q_rev,
        "latest_quarter_net_income": latest_q_ni,
        "latest_quarter_gross_margin": latest_q_gm,
        "latest_quarter_operating_margin": latest_q_om,
        "latest_quarter_net_margin": latest_q_nm,
        "latest_quarter_fcf": latest_q_fcf,
        "q_revenue_yoy": q_rev_yoy,
        "q_net_income_yoy": q_ni_yoy,
        "q_margin_delta": q_margin_delta,
    }


def build_advisor_insights(
    metrics: Dict[str, Any],
    sector_benchmark: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Generate structured Personal Investment Advisor commentary based on 3-year SEC EDGAR financials.
    """
    strengths: List[str] = []
    watchouts: List[str] = []
    score_points = 0
    max_points = 0

    rev_cagr = metrics.get("revenue_cagr")
    ni_cagr = metrics.get("net_income_cagr")
    net_margin = metrics.get("net_margin")
    op_margin = metrics.get("operating_margin")
    roe = metrics.get("roe")
    roa = metrics.get("roa")
    fcf = metrics.get("free_cash_flow")
    fcf_margin = metrics.get("fcf_margin")
    margin_trend = metrics.get("margin_trend_3y")
    dte = metrics.get("debt_to_equity")

    sec_rev_cagr = (sector_benchmark or {}).get("median_revenue_cagr")
    sec_net_margin = (sector_benchmark or {}).get("median_net_margin")
    sec_roe = (sector_benchmark or {}).get("median_roe")

    # 1. Revenue Growth
    if rev_cagr is not None:
        max_points += 25
        if rev_cagr >= 0.12:
            score_points += 25
            strengths.append(f"Strong top-line compounding at {rev_cagr*100:.1f}% annual revenue growth over the past 3 years.")
        elif rev_cagr >= 0.05:
            score_points += 18
            strengths.append(f"Steady revenue expansion ({rev_cagr*100:.1f}% CAGR).")
        elif rev_cagr >= 0:
            score_points += 10
            watchouts.append(f"Modest revenue growth ({rev_cagr*100:.1f}% CAGR) — monitor market share and pricing power.")
        else:
            watchouts.append(f"Contracting top line ({rev_cagr*100:.1f}% CAGR) over the 3-year window.")
        if sec_rev_cagr is not None and rev_cagr > sec_rev_cagr + 0.03:
            strengths.append(f"Outgrowing {metrics['sector']} sector median ({sec_rev_cagr*100:.1f}%).")

    # 2. Earnings Growth
    if ni_cagr is not None:
        max_points += 20
        if ni_cagr >= 0.12:
            score_points += 20
            strengths.append(f"Robust bottom-line growth ({ni_cagr*100:.1f}% Net Income CAGR).")
        elif ni_cagr >= 0.04:
            score_points += 14
        elif ni_cagr < 0:
            watchouts.append(f"Net income declined at {ni_cagr*100:.1f}% CAGR over the past 3 years.")

    # 3. Profitability / Margins
    if net_margin is not None:
        max_points += 20
        if net_margin >= 0.20:
            score_points += 20
            strengths.append(f"High net profitability ({net_margin*100:.1f}% net margin).")
        elif net_margin >= 0.10:
            score_points += 14
        elif net_margin > 0:
            score_points += 8
        else:
            watchouts.append(f"Negative latest-year net margin ({net_margin*100:.1f}%).")
        if sec_net_margin is not None and net_margin > sec_net_margin + 0.03:
            strengths.append(
                f"Net margin ({net_margin*100:.1f}%) exceeds sector median ({sec_net_margin*100:.1f}%)."
            )

    if margin_trend is not None:
        if margin_trend >= 0.02:
            strengths.append(f"Expanding profitability: net margin improved by +{margin_trend*100:.1f}pp over 3 years.")
        elif margin_trend <= -0.025:
            watchouts.append(f"Margin compression: net margin contracted by {margin_trend*100:.1f}pp over 3 years.")

    # 4. Capital Efficiency (ROE / ROA)
    if roe is not None:
        max_points += 20
        if roe >= 0.20:
            score_points += 20
            strengths.append(f"Superior capital efficiency with {roe*100:.1f}% Return on Equity (ROE).")
        elif roe >= 0.12:
            score_points += 14
        elif roe > 0:
            score_points += 7
        else:
            watchouts.append(f"Negative ROE ({roe*100:.1f}%).")
        if sec_roe is not None and roe > sec_roe + 0.05:
            strengths.append(f"ROE outperforms sector median ({sec_roe*100:.1f}%).")

    if roa is not None and roa >= 0.10:
        strengths.append(f"Strong asset productivity ({roa*100:.1f}% ROA).")

    # 5. Cash Flow & Leverage
    if fcf is not None:
        max_points += 15
        if fcf > 0 and (fcf_margin or 0) >= 0.12:
            score_points += 15
            strengths.append(f"Strong free cash flow generation ({(fcf_margin or 0)*100:.1f}% FCF margin).")
        elif fcf > 0:
            score_points += 10
        else:
            watchouts.append("Negative Free Cash Flow in the latest fiscal year.")

    if dte is not None and dte > 2.5:
        watchouts.append(f"Elevated financial leverage (Debt/Equity of {dte:.2f}x) — check interest coverage.")

    # 6. Current-Year Quarterly Momentum (SEC 10-Q)
    q_label = metrics.get("latest_quarter_label")
    q_rev_yoy = metrics.get("q_revenue_yoy")
    q_ni_yoy = metrics.get("q_net_income_yoy")
    q_nm = metrics.get("latest_quarter_net_margin")
    q_m_delta = metrics.get("q_margin_delta")

    if q_label and (q_rev_yoy is not None or q_m_delta is not None):
        max_points += 15
        q_pts = 8  # neutral baseline
        if q_rev_yoy is not None:
            if q_rev_yoy >= 0.12:
                q_pts += 5
                strengths.insert(
                    0,
                    f"Strong recent momentum ({q_label} 10-Q): quarterly revenue grew +{q_rev_yoy*100:.1f}% YoY.",
                )
            elif q_rev_yoy >= 0.04:
                q_pts += 3
                strengths.insert(
                    0,
                    f"Steady recent momentum ({q_label} 10-Q): quarterly revenue grew +{q_rev_yoy*100:.1f}% YoY.",
                )
            elif q_rev_yoy < -0.02:
                q_pts -= 5
                watchouts.insert(
                    0,
                    f"Recent top-line slowdown ({q_label} 10-Q): quarterly revenue fell {q_rev_yoy*100:.1f}% YoY.",
                )
        if q_m_delta is not None and q_nm is not None:
            if q_m_delta >= 0.02:
                q_pts += 2
                strengths.insert(
                    1 if strengths else 0,
                    f"Quarterly profitability expanding ({q_label}): net margin reached {q_nm*100:.1f}% (+{q_m_delta*100:.1f}pp vs. FY).",
                )
            elif q_m_delta <= -0.025:
                q_pts -= 3
                watchouts.insert(
                    1 if watchouts else 0,
                    f"Recent margin pressure ({q_label}): net margin dipped to {q_nm*100:.1f}% ({q_m_delta*100:.1f}pp vs. FY).",
                )
        if q_ni_yoy is not None and q_ni_yoy <= -0.20:
            watchouts.insert(
                0,
                f"Quarterly earnings contraction ({q_label} 10-Q): net income fell {q_ni_yoy*100:.1f}% YoY.",
            )
        score_points += max(0, min(15, q_pts))

    # 7. Valuation Context vs Sector Benchmark
    pe = metrics.get("pe_ratio")
    ev_eb = metrics.get("ev_ebitda")
    sec_pe = (sector_benchmark or {}).get("median_pe")
    sec_ev_eb = (sector_benchmark or {}).get("median_ev_ebitda")
    if pe is not None and sec_pe is not None and pe > 0 and sec_pe > 0:
        if pe < sec_pe * 0.85:
            strengths.append(
                f"Attractive relative valuation: P/E of {pe:.1f}x trades below {metrics['sector']} median ({sec_pe:.1f}x)."
            )
        elif pe > sec_pe * 1.45:
            watchouts.append(
                f"Premium valuation: P/E of {pe:.1f}x is well above {metrics['sector']} median ({sec_pe:.1f}x)."
            )
    elif ev_eb is not None and sec_ev_eb is not None and ev_eb > 0 and sec_ev_eb > 0:
        if ev_eb < sec_ev_eb * 0.85:
            strengths.append(
                f"Discounted EV/EBITDA ({ev_eb:.1f}x) vs. sector median ({sec_ev_eb:.1f}x)."
            )
        elif ev_eb > sec_ev_eb * 1.45:
            watchouts.append(
                f"Elevated EV/EBITDA ({ev_eb:.1f}x) vs. sector median ({sec_ev_eb:.1f}x)."
            )

    normalized_score = round((score_points / max_points) * 100) if max_points > 0 else None

    if normalized_score is None:
        stance = "Pending Data"
    elif normalized_score >= 80:
        stance = "High Conviction Quality"
    elif normalized_score >= 62:
        stance = "Solid Compounder"
    elif normalized_score >= 45:
        stance = "Hold / Selective"
    else:
        stance = "Caution / Turnaround"

    return {
        "advisor_score": normalized_score,
        "stance": stance,
        "strengths": strengths[:5],
        "watchouts": watchouts[:5],
    }


def build_sector_summaries(company_metrics: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Aggregate company metrics by GICS sector."""
    by_sector: Dict[str, List[Dict[str, Any]]] = {}
    for cm in company_metrics:
        by_sector.setdefault(cm["sector"], []).append(cm)

    sectors: List[Dict[str, Any]] = []
    for sector_name, items in sorted(by_sector.items()):
        synced = [i for i in items if i.get("sync_status") == "synced" and i.get("latest_fy") is not None]
        total_mcap = sum(i["market_cap"] for i in items if i.get("market_cap"))
        total_rev = sum(i["revenue"] for i in synced if i.get("revenue"))
        total_ni = sum(i["net_income"] for i in synced if i.get("net_income"))
        total_fcf = sum(i["free_cash_flow"] for i in synced if i.get("free_cash_flow"))

        # Top 3 by market cap (or revenue if market cap missing)
        top_companies = sorted(
            items,
            key=lambda x: (x.get("market_cap") or 0, x.get("revenue") or 0),
            reverse=True,
        )[:4]

        sectors.append(
            {
                "sector": sector_name,
                "company_count": len(items),
                "synced_count": len(synced),
                "total_market_cap": total_mcap or None,
                "total_revenue": total_rev or None,
                "total_net_income": total_ni or None,
                "total_free_cash_flow": total_fcf or None,
                "median_revenue_cagr": _median([i.get("revenue_cagr") for i in synced]),
                "median_net_income_cagr": _median([i.get("net_income_cagr") for i in synced]),
                "median_gross_margin": _median([i.get("gross_margin") for i in synced]),
                "median_operating_margin": _median([i.get("operating_margin") for i in synced]),
                "median_net_margin": _median([i.get("net_margin") for i in synced]),
                "median_roe": _median([i.get("roe") for i in synced]),
                "median_roa": _median([i.get("roa") for i in synced]),
                "median_pe": _median([i.get("pe_ratio") for i in synced if i.get("pe_ratio") and 0 < i["pe_ratio"] < 150]),
                "median_ev_ebitda": _median([i.get("ev_ebitda") for i in synced if i.get("ev_ebitda") and 0 < i["ev_ebitda"] < 100]),
                "median_ps": _median([i.get("ps_ratio") for i in synced if i.get("ps_ratio") and 0 < i["ps_ratio"] < 50]),
                "median_pb": _median([i.get("pb_ratio") for i in synced if i.get("pb_ratio") and 0 < i["pb_ratio"] < 50]),
                "median_p_fcf": _median([i.get("p_fcf_ratio") for i in synced if i.get("p_fcf_ratio") and 0 < i["p_fcf_ratio"] < 150]),
                "median_fcf_yield": _median([i.get("fcf_yield") for i in synced if i.get("fcf_yield") is not None and -0.5 < i["fcf_yield"] < 0.5]),
                "top_tickers": [c["ticker"] for c in top_companies],
            }
        )

    # Sort sectors by total market cap descending, then company count
    sectors.sort(key=lambda s: (s.get("total_market_cap") or 0, s["company_count"]), reverse=True)
    return sectors


def compute_portfolio_analytics(
    holdings: List[Dict[str, Any]],
    company_map: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """Compute portfolio valuation, P&L, sector weights, and weighted fundamentals."""
    enriched: List[Dict[str, Any]] = []
    total_value = 0.0
    total_cost = 0.0

    for h in holdings:
        tk = h["ticker"]
        cm = company_map.get(tk) or {}
        shares = float(h["shares"])
        avg_cost = float(h["avg_cost"])
        price = cm.get("price")
        cost_basis = shares * avg_cost
        market_value = shares * price if price is not None else cost_basis
        unrealized_pl = market_value - cost_basis
        unrealized_pl_pct = (unrealized_pl / cost_basis) if cost_basis > 0 else None

        total_value += market_value
        total_cost += cost_basis

        enriched.append(
            {
                "ticker": tk,
                "name": cm.get("name", tk),
                "sector": cm.get("sector", "Unknown"),
                "shares": shares,
                "avg_cost": avg_cost,
                "price": price,
                "cost_basis": cost_basis,
                "market_value": market_value,
                "unrealized_pl": unrealized_pl,
                "unrealized_pl_pct": unrealized_pl_pct,
                "notes": h.get("notes"),
                "updated_at": h.get("updated_at"),
                "pe_ratio": cm.get("pe_ratio"),
                "ev_ebitda": cm.get("ev_ebitda"),
                "revenue_cagr": cm.get("revenue_cagr"),
                "net_margin": cm.get("net_margin"),
                "roe": cm.get("roe"),
                "advisor_score": cm.get("advisor_score"),
                "advisor_stance": cm.get("advisor_stance"),
            }
        )

    sector_totals: Dict[str, Dict[str, Any]] = {}
    w_pe_num = w_pe_den = 0.0
    w_cagr_num = w_cagr_den = 0.0
    w_nm_num = w_nm_den = 0.0

    for item in enriched:
        w = (item["market_value"] / total_value) if total_value > 0 else 0.0
        item["weight_pct"] = w

        sec = item["sector"]
        if sec not in sector_totals:
            sector_totals[sec] = {"sector": sec, "value": 0.0, "count": 0}
        sector_totals[sec]["value"] += item["market_value"]
        sector_totals[sec]["count"] += 1

        if item.get("pe_ratio") and 0 < item["pe_ratio"] < 150:
            w_pe_num += item["pe_ratio"] * w
            w_pe_den += w
        if item.get("revenue_cagr") is not None:
            w_cagr_num += item["revenue_cagr"] * w
            w_cagr_den += w
        if item.get("net_margin") is not None:
            w_nm_num += item["net_margin"] * w
            w_nm_den += w

    enriched.sort(key=lambda x: x["market_value"], reverse=True)
    sector_allocation = []
    for s in sector_totals.values():
        s["weight_pct"] = (s["value"] / total_value) if total_value > 0 else 0.0
        sector_allocation.append(s)
    sector_allocation.sort(key=lambda x: x["value"], reverse=True)

    total_pl = total_value - total_cost
    total_pl_pct = (total_pl / total_cost) if total_cost > 0 else None

    return {
        "summary": {
            "holdings_count": len(enriched),
            "total_value": total_value,
            "total_cost": total_cost,
            "total_pl": total_pl,
            "total_pl_pct": total_pl_pct,
            "weighted_pe": (w_pe_num / w_pe_den) if w_pe_den > 0 else None,
            "weighted_revenue_cagr": (w_cagr_num / w_cagr_den) if w_cagr_den > 0 else None,
            "weighted_net_margin": (w_nm_num / w_nm_den) if w_nm_den > 0 else None,
        },
        "holdings": enriched,
        "sector_allocation": sector_allocation,
    }
