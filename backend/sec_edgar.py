from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import httpx

SEC_USER_AGENT = "PersonalInvestmentAdvisorDashboard/1.0 (advisor@local-dashboard.app)"
SEC_HEADERS = {
    "User-Agent": SEC_USER_AGENT,
    "Accept-Encoding": "gzip, deflate",
    "Accept": "application/json",
}

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"

# Ordered US-GAAP XBRL concept lists (first matching concept with data for a year wins)
DURATION_CONCEPTS: Dict[str, List[str]] = {
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueGoodsNet",
        "SalesRevenueServicesNet",
        "RegulatedAndUnregulatedOperatingRevenue",
        "InterestAndDividendIncomeOperating",
        "FinancialServicesRevenue",
        "RealEstateRevenueNet",
        "HealthCareOrganizationRevenue",
        "ElectricUtilityRevenue",
    ],
    "cost_of_revenue": [
        "CostOfGoodsAndServicesSold",
        "CostOfRevenue",
        "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization",
        "CostOfGoodsSold",
        "CostOfServices",
        "BenefitsLossesAndExpenses",
    ],
    "gross_profit": [
        "GrossProfit",
    ],
    "operating_expenses": [
        "OperatingExpenses",
        "CostsAndExpenses",
        "NoninterestExpense",
    ],
    "operating_income": [
        "OperatingIncomeLoss",
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ],
    "net_income": [
        "NetIncomeLoss",
        "ProfitLoss",
        "NetIncomeLossAvailableToCommonStockholdersBasic",
    ],
    "eps_diluted": [
        "EarningsPerShareDiluted",
        "EarningsPerShareBasic",
    ],
    "depreciation_amortization": [
        "DepreciationDepletionAndAmortization",
        "DepreciationAndAmortization",
        "Depreciation",
    ],
    "operating_cash_flow": [
        "NetCashProvidedByUsedInOperatingActivities",
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ],
    "capital_expenditures": [
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PaymentsToAcquireProductiveAssets",
        "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets",
        "PaymentsForCapitalImprovements",
    ],
    "investing_cash_flow": [
        "NetCashProvidedByUsedInInvestingActivities",
        "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations",
    ],
    "financing_cash_flow": [
        "NetCashProvidedByUsedInFinancingActivities",
        "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations",
    ],
    "dividends_paid": [
        "PaymentsOfDividends",
        "PaymentsOfDividendsCommonStock",
        "PaymentsOfOrdinaryDividends",
    ],
}

INSTANT_CONCEPTS: Dict[str, List[str]] = {
    "total_assets": [
        "Assets",
    ],
    "current_assets": [
        "AssetsCurrent",
    ],
    "cash_and_equivalents": [
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        "CashAndDueFromBanks",
        "Cash",
    ],
    "total_liabilities": [
        "Liabilities",
    ],
    "current_liabilities": [
        "LiabilitiesCurrent",
    ],
    "long_term_debt": [
        "LongTermDebtNoncurrent",
        "LongTermDebt",
        "LongTermDebtAndCapitalLeaseObligations",
        "LongTermNotesPayable",
    ],
    "short_term_debt": [
        "ShortTermBorrowings",
        "DebtCurrent",
        "LongTermDebtCurrent",
        "CommercialPaper",
    ],
    "stockholders_equity": [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ],
}

ANNUAL_FORMS = {"10-K", "10-K/A", "20-F", "20-F/A"}


def fetch_sec_ticker_to_cik(client: Optional[httpx.Client] = None) -> Dict[str, str]:
    """Fetch official SEC ticker -> 10-digit CIK mapping."""
    close_client = client is None
    if client is None:
        client = httpx.Client(headers=SEC_HEADERS, timeout=30.0)
    try:
        resp = client.get(SEC_TICKERS_URL)
        resp.raise_for_status()
        raw = resp.json()
        mapping: Dict[str, str] = {}
        for item in raw.values():
            ticker = str(item.get("ticker", "")).upper().strip()
            cik_num = item.get("cik_str")
            if ticker and cik_num is not None:
                cik = str(int(cik_num)).zfill(10)
                mapping[ticker] = cik
                # Also map dot/dash variants (e.g., BRK-B <-> BRK.B)
                if "-" in ticker:
                    mapping[ticker.replace("-", ".")] = cik
                if "." in ticker:
                    mapping[ticker.replace(".", "-")] = cik
        return mapping
    finally:
        if close_client:
            client.close()


def _parse_date(s: Optional[str]) -> Optional[datetime]:
    if not s:
        return None
    try:
        return datetime.strptime(s[:10], "%Y-%m-%d")
    except ValueError:
        return None


def _is_full_year_duration(start_str: Optional[str], end_str: Optional[str]) -> bool:
    start_dt = _parse_date(start_str)
    end_dt = _parse_date(end_str)
    if not start_dt or not end_dt:
        return False
    days = (end_dt - start_dt).days
    return 330 <= days <= 385


def _infer_fiscal_year(end_str: str) -> Optional[int]:
    dt = _parse_date(end_str)
    if not dt:
        return None
    # Companies with Jan fiscal year end (e.g., WMT, NVDA, HD) report FY for the prior calendar year
    # or the end year depending on convention; using end_date year is standard in SEC XBRL
    # except Jan 1-15 (52/53-week calendars ending in early Jan belong to prior year)
    if dt.month == 1 and dt.day <= 15:
        return dt.year - 1
    return dt.year


def _extract_duration_series(
    us_gaap: Dict[str, Any],
    concept_names: List[str],
    unit_key: str = "USD",
) -> Dict[int, Tuple[float, str, str, str]]:
    """
    Return {fiscal_year: (val, period_end, filed, form)} for full-year 10-K facts.
    Tries concept_names in priority order and merges missing years from fallback tags.
    """
    result: Dict[int, Tuple[float, str, str, str]] = {}
    for concept in concept_names:
        node = us_gaap.get(concept)
        if not node:
            continue
        units = node.get("units", {})
        entries = units.get(unit_key)
        if not entries and unit_key == "USD":
            entries = units.get("USD/shares")
        if not entries:
            continue

        concept_years: Dict[int, Tuple[float, str, str, str]] = {}
        for item in entries:
            form = str(item.get("form", ""))
            if form not in ANNUAL_FORMS:
                continue
            start_s = item.get("start")
            end_s = item.get("end")
            if not _is_full_year_duration(start_s, end_s):
                continue
            val = item.get("val")
            if val is None:
                continue
            fy = _infer_fiscal_year(end_s)
            if fy is None:
                continue
            filed = str(item.get("filed", ""))
            existing = concept_years.get(fy)
            # Prefer latest filed 10-K (captures restatements/comparative revisions)
            if existing is None or filed >= existing[2]:
                concept_years[fy] = (float(val), str(end_s)[:10], filed, form)

        for fy, tup in concept_years.items():
            if fy not in result:
                result[fy] = tup
    return result


def _extract_instant_series(
    us_gaap: Dict[str, Any],
    concept_names: List[str],
    target_ends: Dict[int, str],
) -> Dict[int, Tuple[float, str, str, str]]:
    """
    Return {fiscal_year: (val, period_end, filed, form)} for balance sheet instant facts.
    """
    result: Dict[int, Tuple[float, str, str, str]] = {}
    for concept in concept_names:
        node = us_gaap.get(concept)
        if not node:
            continue
        entries = node.get("units", {}).get("USD")
        if not entries:
            continue

        concept_years: Dict[int, Tuple[float, str, str, str]] = {}
        for item in entries:
            form = str(item.get("form", ""))
            if form not in ANNUAL_FORMS:
                continue
            end_s = item.get("end")
            val = item.get("val")
            if not end_s or val is None:
                continue
            fy = _infer_fiscal_year(end_s)
            if fy is None:
                continue
            # If we know the exact fiscal year end date from P&L, prefer matching end dates
            target_end = target_ends.get(fy)
            if target_end and str(end_s)[:10] != target_end:
                # Allow slight mismatch only if same year/month
                if str(end_s)[:7] != target_end[:7]:
                    continue
            filed = str(item.get("filed", ""))
            existing = concept_years.get(fy)
            if existing is None or filed >= existing[2]:
                concept_years[fy] = (float(val), str(end_s)[:10], filed, form)

        for fy, tup in concept_years.items():
            if fy not in result:
                result[fy] = tup
    return result


def parse_company_facts(facts_json: Dict[str, Any], years_limit: int = 4) -> List[Dict[str, Any]]:
    """
    Parse SEC EDGAR companyfacts JSON into clean annual financial statements
    (Income Statement, Balance Sheet, Cash Flow Statement) for the most recent `years_limit` fiscal years.
    """
    facts = facts_json.get("facts", {})
    us_gaap = facts.get("us-gaap", {})
    if not us_gaap:
        # Some foreign/ADR issuers use ifrs-full
        us_gaap = facts.get("ifrs-full", {})
    if not us_gaap:
        return []

    duration_data: Dict[str, Dict[int, Tuple[float, str, str, str]]] = {}
    for field, concepts in DURATION_CONCEPTS.items():
        unit = "USD/shares" if field == "eps_diluted" else "USD"
        duration_data[field] = _extract_duration_series(us_gaap, concepts, unit_key=unit)

    # Determine available fiscal years from revenue, net_income, or operating_cash_flow
    year_meta: Dict[int, Tuple[str, str, str]] = {}
    for anchor in ("revenue", "net_income", "operating_cash_flow"):
        for fy, (_, end_s, filed, form) in duration_data.get(anchor, {}).items():
            if fy not in year_meta or filed > year_meta[fy][1]:
                year_meta[fy] = (end_s, filed, form)

    if not year_meta:
        return []

    target_ends = {fy: meta[0] for fy, meta in year_meta.items()}

    instant_data: Dict[str, Dict[int, Tuple[float, str, str, str]]] = {}
    for field, concepts in INSTANT_CONCEPTS.items():
        instant_data[field] = _extract_instant_series(us_gaap, concepts, target_ends)

    # Keep the latest `years_limit` fiscal years (default 4 so 3Y views & 3Y CAGR are solid)
    sorted_years = sorted(year_meta.keys())[-years_limit:]

    statements: List[Dict[str, Any]] = []
    for fy in sorted_years:
        period_end, filing_date, form = year_meta[fy]

        def d_val(key: str) -> Optional[float]:
            t = duration_data.get(key, {}).get(fy)
            return t[0] if t is not None else None

        def i_val(key: str) -> Optional[float]:
            t = instant_data.get(key, {}).get(fy)
            return t[0] if t is not None else None

        revenue = d_val("revenue")
        cost_of_revenue = d_val("cost_of_revenue")
        gross_profit = d_val("gross_profit")
        if gross_profit is None and revenue is not None and cost_of_revenue is not None:
            gross_profit = revenue - cost_of_revenue

        operating_income = d_val("operating_income")
        operating_expenses = d_val("operating_expenses")
        if operating_expenses is None and gross_profit is not None and operating_income is not None:
            operating_expenses = gross_profit - operating_income

        net_income = d_val("net_income")
        eps_diluted = d_val("eps_diluted")
        da = d_val("depreciation_amortization")
        ebitda = (operating_income + abs(da)) if (operating_income is not None and da is not None) else None

        total_assets = i_val("total_assets")
        current_assets = i_val("current_assets")
        cash = i_val("cash_and_equivalents")
        equity = i_val("stockholders_equity")
        total_liabilities = i_val("total_liabilities")
        if total_liabilities is None and total_assets is not None and equity is not None:
            total_liabilities = total_assets - equity

        current_liabilities = i_val("current_liabilities")
        lt_debt = i_val("long_term_debt")
        st_debt = i_val("short_term_debt")
        total_debt: Optional[float] = None
        if lt_debt is not None or st_debt is not None:
            total_debt = (lt_debt or 0.0) + (st_debt or 0.0)

        ocf = d_val("operating_cash_flow")
        capex_raw = d_val("capital_expenditures")
        # SEC PaymentsToAcquirePropertyPlantAndEquipment is usually positive cash outflow
        capex = abs(capex_raw) if capex_raw is not None else None
        fcf = (ocf - capex) if (ocf is not None and capex is not None) else None

        icf = d_val("investing_cash_flow")
        fcf_fin = d_val("financing_cash_flow")
        dividends_raw = d_val("dividends_paid")
        dividends_paid = abs(dividends_raw) if dividends_raw is not None else None

        statements.append(
            {
                "fiscal_year": fy,
                "period_end": period_end,
                "filing_date": filing_date,
                "form": form,
                "revenue": revenue,
                "cost_of_revenue": cost_of_revenue,
                "gross_profit": gross_profit,
                "operating_expenses": operating_expenses,
                "operating_income": operating_income,
                "net_income": net_income,
                "eps_diluted": eps_diluted,
                "ebitda": ebitda,
                "total_assets": total_assets,
                "current_assets": current_assets,
                "cash_and_equivalents": cash,
                "total_liabilities": total_liabilities,
                "current_liabilities": current_liabilities,
                "long_term_debt": lt_debt,
                "total_debt": total_debt,
                "stockholders_equity": equity,
                "operating_cash_flow": ocf,
                "capital_expenditures": capex,
                "free_cash_flow": fcf,
                "investing_cash_flow": icf,
                "financing_cash_flow": fcf_fin,
                "dividends_paid": dividends_paid,
            }
        )

    return statements


def fetch_company_financials_from_sec(
    cik: str,
    client: Optional[httpx.Client] = None,
    years_limit: int = 4,
) -> List[Dict[str, Any]]:
    """Fetch and parse official SEC EDGAR company facts for a given 10-digit CIK."""
    close_client = client is None
    if client is None:
        client = httpx.Client(headers=SEC_HEADERS, timeout=30.0)
    try:
        cik_padded = str(int(cik)).zfill(10)
        url = SEC_FACTS_URL.format(cik=cik_padded)
        resp = client.get(url)
        resp.raise_for_status()
        return parse_company_facts(resp.json(), years_limit=years_limit)
    finally:
        if close_client:
            client.close()
