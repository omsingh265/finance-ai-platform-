"""Fraud agent: scores an invoice with fixed rules. The scoring is a pure function (see score_fraud)."""
from datetime import date

from app.agents.common import (AgentState, gather, missing_invoice_message, money, normalize_vendor, num,
                               resolve_invoice, sql, to_date, vendor_prefix_pattern)
from app import mcp_client

NAME = "fraud"
DESCRIPTION = "Scores invoices for fraud risk (duplicates, outliers, unknown/suspended vendors, date anomalies, ERP checks)."
TOOLS = ["sql_query", "erp_lookup"]

# code -> (severity, points)
RULES = {
    "DUPLICATE_INVOICE": ("HIGH", 40),
    "AMOUNT_OUTLIER": ("MEDIUM", 25),  # HIGH / 35 when > 5x the vendor average
    "ROUND_AMOUNT": ("LOW", 10),
    "UNKNOWN_VENDOR": ("MEDIUM", 20),
    "VENDOR_NOT_ACTIVE": ("HIGH", 35),
    "DUE_BEFORE_ISSUE": ("MEDIUM", 20),
    "ERP_VENDOR_BLOCKED": ("HIGH", 25),
    "ERP_VENDOR_NOT_FOUND": ("LOW", 10),
}


def risk_level(score: int) -> str:
    return "LOW" if score < 30 else "MEDIUM" if score < 60 else "HIGH"


def interpret_erp(res: dict | None) -> str:
    """Reduce an erp_lookup response to: unchecked | not_found | blocked | ok."""
    if not res or "error" in res:
        return "unchecked"
    records = res.get("results") or res.get("matches") or res.get("records")
    if records is None:
        rec = res.get("record") or res.get("vendor") or (res if "approved" in res else None)
        records = [rec] if isinstance(rec, dict) else []
    if not records:
        return "not_found"
    return "ok" if records[0].get("approved") is not False else "blocked"


def score_fraud(inv: dict, vendor: dict | None, duplicates: list[dict],
                previous_totals: list[float], erp_status: str = "unchecked") -> dict:
    """Pure scoring. `duplicates`: other rows with same number+vendor. `previous_totals`: earlier totals
    of the same vendor. `erp_status`: see interpret_erp."""
    flags: list[dict] = []

    def add(code: str, message: str, severity: str | None = None, points: int | None = None):
        sev, pts = RULES[code]
        flags.append({"code": code, "severity": severity or sev, "message": message, "points": points or pts})

    total = num(inv.get("total_amount"))
    if duplicates:
        ids = ", ".join(str(d.get("id")) for d in duplicates)
        add("DUPLICATE_INVOICE", f"Invoice number {inv.get('invoice_number')} already exists for this vendor (invoice id {ids}).")
    if len(previous_totals) >= 2:
        avg = sum(previous_totals) / len(previous_totals)
        if avg > 0 and total > 3 * avg:
            ratio = total / avg
            high = ratio > 5
            add("AMOUNT_OUTLIER",
                f"Total {money(total)} is {ratio:.1f}x the vendor's average of {money(avg)} over {len(previous_totals)} previous invoices.",
                "HIGH" if high else "MEDIUM", 35 if high else 25)
    if total >= 5000 and round(total * 100) % 100000 == 0:
        add("ROUND_AMOUNT", f"Total {money(total)} is a suspiciously round amount.")
    if vendor is None:
        add("UNKNOWN_VENDOR", f"Vendor '{str(inv.get('vendor_name') or '')[:80]}' is not in the vendor master.")
    elif str(vendor.get("status")).upper() in ("SUSPENDED", "INACTIVE"):
        add("VENDOR_NOT_ACTIVE", f"Vendor '{vendor.get('name')}' is {vendor.get('status')}; it must not be paid.")
    issue, due = to_date(inv.get("issue_date")), to_date(inv.get("due_date"))
    if issue and due and due < issue:
        add("DUE_BEFORE_ISSUE", f"Due date {due} is before the issue date {issue}.")
    if erp_status == "blocked":
        add("ERP_VENDOR_BLOCKED", "The ERP marks this vendor as not approved (blocked).")
    elif erp_status == "not_found":
        add("ERP_VENDOR_NOT_FOUND", "The vendor does not exist in the ERP.")

    score = min(100, sum(f["points"] for f in flags))
    return {"riskScore": score, "riskLevel": risk_level(score),
            "flags": [{k: f[k] for k in ("code", "severity", "message")} for f in flags]}


# ---------- pure selection helpers (candidate rows come from SQL prefilters) ----------

def same_vendor(inv: dict, row: dict) -> bool:
    """Same vendor id, or same normalised non-empty name. An empty name never matches anything."""
    vid = inv.get("vendor_id")
    if vid and row.get("vendor_id") and int(vid) == int(row["vendor_id"]):
        return True
    mine = normalize_vendor(inv.get("vendor_name"))
    return bool(mine) and mine == normalize_vendor(row.get("vendor_name"))


def normalize_number(value) -> str:
    """Comparable invoice number; '' (=> duplicate rule skipped) for missing values, incl. the strings 'None'/'null'."""
    text = str(value).strip().upper() if value is not None else ""
    return "" if text in ("NONE", "NULL", "N/A", "NA", "-") else text


def select_duplicates(inv: dict, rows: list[dict]) -> list[dict]:
    """Other invoices with the same number and vendor. No invoice number => rule is skipped."""
    number = normalize_number(inv.get("invoice_number"))
    if not number:
        return []
    return [r for r in rows if str(r.get("id")) != str(inv.get("id"))
            and normalize_number(r.get("invoice_number")) == number and same_vendor(inv, r)]


def select_previous_totals(inv: dict, rows: list[dict], limit: int = 20) -> list[float]:
    """Totals of the vendor's earlier invoices: same currency, not REJECTED, ordered by issue date (newest first)."""
    currency = str(inv.get("currency") or "").upper()
    issue = to_date(inv.get("issue_date"))
    picked = []
    for r in rows:
        if str(r.get("id")) == str(inv.get("id")) or str(r.get("status") or "").upper() == "REJECTED":
            continue
        if currency and str(r.get("currency") or "").upper() != currency:
            continue
        if not same_vendor(inv, r):
            continue
        r_issue = to_date(r.get("issue_date"))
        if issue and r_issue:
            if r_issue > issue:
                continue
        elif int(r.get("id") or 0) >= int(inv.get("id") or 0):  # no dates to compare: fall back to insertion order
            continue
        picked.append((r_issue or date.min, int(r.get("id") or 0), num(r.get("total_amount"))))
    picked.sort(reverse=True)
    return [total for _, _, total in picked[:limit]]


def match_vendor(inv: dict, rows: list[dict]) -> dict | None:
    """Vendor master row: by id first, then by normalised name."""
    vid = inv.get("vendor_id")
    if vid:
        for r in rows:
            if str(r.get("id")) == str(vid):
                return r
    mine = normalize_vendor(inv.get("vendor_name"))
    if mine:
        for r in rows:
            if normalize_vendor(r.get("name")) == mine:
                return r
    return None


async def analyze(inv: dict) -> dict:
    """Fetch the supporting facts through MCP tools (all values bound as parameters), then score."""
    vid = int(inv["vendor_id"]) if inv.get("vendor_id") else None
    vendor_name = str(inv.get("vendor_name") or "")
    prefix = vendor_prefix_pattern(vendor_name)
    number = normalize_number(inv.get("invoice_number"))
    inv_id = int(inv["id"])

    # vendor predicate: by id and/or by first-word prefix of the name (exact normalised match happens in Python)
    preds, vparams = [], []
    if vid:
        preds.append("vendor_id = %s")
        vparams.append(vid)
    if prefix:
        preds.append("lower(vendor_name) LIKE %s")
        vparams.append(prefix)
    inv_where = f"({' OR '.join(preds)})" if preds else "FALSE"

    m_preds, m_params = [], []
    if vid:
        m_preds.append("id = %s")
        m_params.append(vid)
    if prefix:
        m_preds.append("lower(name) LIKE %s")
        m_params.append(prefix)
    master_where = f"({' OR '.join(m_preds)})" if m_preds else "FALSE"

    vendors, dups, prev, erp = await gather(
        sql(f"SELECT id, name, status FROM vendor.vendors WHERE {master_where} LIMIT 50", params=m_params or None),
        sql("SELECT id, vendor_id, vendor_name, invoice_number FROM invoice.invoices "
            f"WHERE upper(trim(invoice_number)) = %s AND id <> %s AND {inv_where} LIMIT 50",
            params=[number, inv_id, *vparams]) if number else _none(),
        sql("SELECT id, vendor_id, vendor_name, total_amount, currency, status, issue_date FROM invoice.invoices "
            f"WHERE id <> %s AND status <> 'REJECTED' AND {inv_where} "
            "ORDER BY issue_date DESC NULLS LAST, id DESC LIMIT 200", params=[inv_id, *vparams]),
        mcp_client.call_tool("erp_lookup", {"entity": "vendor", "query": vendor_name}) if vendor_name.strip() else _none(),
    )
    return score_fraud(inv, match_vendor(inv, vendors), select_duplicates(inv, dups or []),
                       select_previous_totals(inv, prev), interpret_erp(erp))


async def _none():
    return None


def format_result(inv: dict, result: dict) -> str:
    lines = [f"Fraud check for invoice {inv.get('invoice_number')} (total {money(inv.get('total_amount'), inv.get('currency') or '')}): "
             f"risk {result['riskLevel']} ({result['riskScore']}/100)."]
    lines += [f"- [{f['severity']}] {f['code']}: {f['message']}" for f in result["flags"]]
    if not result["flags"]:
        lines.append("- No fraud indicators fired.")
    return "\n".join(lines)


PORTFOLIO_INVOICES_SQL = (
    "SELECT id, invoice_number, vendor_name, total_amount, currency, status, risk_score, risk_level "
    "FROM invoice.invoices WHERE risk_level IN ('HIGH','MEDIUM') AND status <> 'REJECTED' "
    "ORDER BY risk_score DESC, id DESC LIMIT 8")
PORTFOLIO_VENDORS_SQL = (
    "SELECT vendor_name, count(*) AS invoices, count(*) FILTER (WHERE risk_level = 'HIGH') AS high, "
    "max(risk_score) AS max_score FROM invoice.invoices WHERE status <> 'REJECTED' AND risk_level IS NOT NULL "
    "GROUP BY vendor_name HAVING max(risk_score) >= 30 ORDER BY max(risk_score) DESC, count(*) DESC LIMIT 5")


def format_portfolio(invoices: list[dict], vendors: list[dict]) -> str:
    """Portfolio view for questions that name no invoice ("which vendors look risky?"). Uses stored risk scores."""
    if not invoices:
        return "No open invoice currently carries a MEDIUM or HIGH risk score."
    lines = ["Highest-risk invoices (rejected ones excluded):"]
    for r in invoices:
        lines.append(f"- #{r['id']} {r['invoice_number']} {r['vendor_name']}, "
                     f"{money(r['total_amount'], r.get('currency') or '')} [{r['status']}]: "
                     f"{r['risk_level']} ({int(num(r['risk_score']))})")
    if vendors:
        lines.append("Vendors with elevated risk:")
        for v in vendors:
            lines.append(f"- {v['vendor_name']}: {int(num(v['invoices']))} invoice(s), "
                         f"{int(num(v['high']))} HIGH, highest score {int(num(v['max_score']))}")
    lines.append("Ask for 'analyze invoice <id>' to see the exact rule codes behind a score.")
    return "\n".join(lines)


async def run(state: AgentState) -> dict:
    inv = await resolve_invoice(state)
    if inv is None:
        if missing_invoice_message(state) is None:  # no invoice named at all: answer at portfolio level
            invoices, vendors = await gather(sql(PORTFOLIO_INVOICES_SQL), sql(PORTFOLIO_VENDORS_SQL))
            return {"summary": format_portfolio(invoices, vendors)}
        return {"summary": missing_invoice_message(state)}
    result = await analyze(inv)
    return {"summary": format_result(inv, result), "data": result}
