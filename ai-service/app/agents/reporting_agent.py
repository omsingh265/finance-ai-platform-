"""Reporting agent: spend by status / vendor / month, totals and ratios."""
from app import mcp_client
from app.agents.common import AgentState, gather, money, num, sql

NAME = "reporting"
DESCRIPTION = "Builds spend reports: totals, by status, top vendors, by month, and paid ratio."
TOOLS = ["sql_query", "calculate"]


async def run(state: AgentState) -> dict:
    by_status, by_vendor, by_month = await gather(
        sql("SELECT status, count(*) AS n, COALESCE(sum(total_amount),0) AS amount FROM invoice.invoices GROUP BY status ORDER BY amount DESC"),
        sql("SELECT vendor_name, count(*) AS n, COALESCE(sum(total_amount),0) AS amount FROM invoice.invoices GROUP BY vendor_name ORDER BY amount DESC LIMIT 5"),
        sql("SELECT to_char(date_trunc('month', issue_date), 'YYYY-MM') AS month, count(*) AS n, COALESCE(sum(total_amount),0) AS amount "
            "FROM invoice.invoices WHERE issue_date IS NOT NULL GROUP BY 1 ORDER BY 1"),
    )
    if not by_status:
        return {"summary": "There are no invoices yet, so there is nothing to report."}

    total = sum(num(r["amount"]) for r in by_status)
    count = sum(int(r["n"]) for r in by_status)
    paid = sum(num(r["amount"]) for r in by_status if r["status"] == "PAID")
    ratio = await mcp_client.call_tool("calculate", {"expression": f"round({paid} / {total} * 100, 1)"}) if total else {}

    lines = [f"Spend report: {count} invoices worth {money(total)} in total."]
    if "result" in ratio:
        lines.append(f"- Paid so far: {money(paid)} ({ratio['result']}% of total value).")
    lines.append("By status:")
    lines += [f"- {r['status']}: {r['n']} invoices, {money(r['amount'])}" for r in by_status]
    lines.append("Top vendors by amount:")
    lines += [f"- {r['vendor_name']}: {r['n']} invoices, {money(r['amount'])}" for r in by_vendor]
    lines.append("By month (issue date):")
    lines += [f"- {r['month']}: {r['n']} invoices, {money(r['amount'])}" for r in by_month]
    return {"summary": "\n".join(lines), "data": {"total": total, "count": count, "paid": paid}}
