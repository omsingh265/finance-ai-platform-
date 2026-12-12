"""Manual routing evaluation (needs a running Ollama): `make llm-eval`.
Compares keyword-only routing with the production routing (LLM + keywords) on labelled questions.
An answer counts as correct when every expected agent is in the plan (extra agents are allowed, up to 3)."""
import asyncio
import time

from app.agents.supervisor import GREETING, keyword_plan, llm_plan, merge_plans
from app.config import settings

# (question, has_invoice_ref, expected agents)
CASES = [
    ("Is invoice 12 suspicious?", True, {"fraud"}),
    ("Does invoice 7 comply with our tax policy?", True, {"compliance"}),
    ("Review invoice 3", True, {"fraud", "compliance"}),
    ("Show the audit trail for invoice 4", True, {"audit"}),
    ("Who approved invoice 9 and when?", True, {"audit"}),
    ("Spend by vendor", False, {"reporting"}),
    ("What is our total spend this month?", False, {"reporting"}),
    ("Top five vendors by amount", False, {"reporting"}),
    ("Which approved invoices have no completed payment?", False, {"reconciliation"}),
    ("Are there any failed payments?", False, {"reconciliation"}),
    ("Do any payment amounts differ from the invoice total?", False, {"reconciliation"}),
    ("What is the CFO approval threshold?", False, {"compliance"}),
    ("Which currencies are allowed?", False, {"compliance"}),
    ("List pending invoices", False, {"invoice"}),
    ("Show overdue invoices", False, {"invoice"}),
    ("What is the status of invoice 21?", True, {"invoice"}),
    ("Any duplicate invoices?", False, {"fraud"}),
    ("Which vendors look risky?", False, {"fraud"}),
    ("Is the payment limit 50,000?", False, {"compliance"}),
    ("Can you check if Acme invoices were all paid?", False, {"invoice"}),
    ("Anything unusual about Shady Holdings?", False, {"fraud"}),
    ("How much have we paid Globex so far?", False, {"reporting"}),
    ("Why did payment for invoice 10 fail?", True, {"reconciliation"}),
]


def correct(plan: list[str], expected: set[str]) -> bool:
    return expected <= set(plan)


async def main() -> None:
    print(f"routing eval: provider={settings.llm_provider} model={settings.ollama_model} cases={len(CASES)}")
    kw_ok = llm_ok = 0
    latencies = []
    for question, has_ref, expected in CASES:
        kw = keyword_plan(question, has_ref)
        started = time.perf_counter()
        from_llm = await llm_plan(question)
        latencies.append(time.perf_counter() - started)
        final = merge_plans(kw, from_llm)
        kw_ok += correct(kw, expected)
        llm_ok += correct(final, expected)
        mark = "ok " if correct(final, expected) else "MISS"
        print(f"  [{mark}] kw={kw!s:38} llm={from_llm!s:30} -> {final}   expected {sorted(expected)}   | {question}")
    n = len(CASES)
    latencies.sort()
    print(f"\nkeyword-only accuracy : {kw_ok}/{n} ({100 * kw_ok / n:.0f}%)")
    print(f"LLM + keywords        : {llm_ok}/{n} ({100 * llm_ok / n:.0f}%)")
    print(f"routing latency       : median {latencies[len(latencies) // 2]:.2f}s, max {latencies[-1]:.2f}s")
    assert llm_ok >= kw_ok, "LLM routing must never be worse than keywords alone"
    assert not GREETING.match("review invoice 5")


if __name__ == "__main__":
    asyncio.run(main())
