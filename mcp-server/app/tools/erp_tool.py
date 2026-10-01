"""erp_lookup: in-memory MOCK ERP (no real ERP exists in this demo)."""
import difflib

SOURCE = "MOCK_ERP"

VENDORS = [
    {"name": "Acme Office Supplies", "approved": True, "payment_terms": "Net 30", "credit_limit": 50000, "status": "active"},
    {"name": "Globex Cloud Services", "approved": True, "payment_terms": "Net 30", "credit_limit": 100000, "status": "active"},
    {"name": "Initech Consulting", "approved": True, "payment_terms": "Net 45", "credit_limit": 40000, "status": "active"},
    {"name": "Umbrella Logistics", "approved": False, "payment_terms": "Net 30", "credit_limit": 0,
     "status": "blocked: compliance review"},
]
PURCHASE_ORDERS = [
    {"po_number": "PO-1001", "vendor": "Acme Office Supplies", "amount": 10000, "currency": "USD", "status": "OPEN"},
    {"po_number": "PO-2001", "vendor": "Globex Cloud Services", "amount": 15000, "currency": "USD", "status": "OPEN"},
    {"po_number": "PO-3001", "vendor": "Initech Consulting", "amount": 20000, "currency": "USD", "status": "OPEN"},
]


def _best(query: str, names: list[str]) -> list[str]:
    q = query.strip().lower()
    hits = [n for n in names if q in n.lower() or n.lower() in q]
    if hits:
        return hits
    return difflib.get_close_matches(q, [n.lower() for n in names], n=3, cutoff=0.75) and [
        n for n in names if n.lower() in difflib.get_close_matches(q, [x.lower() for x in names], n=3, cutoff=0.75)
    ]


def erp_lookup(entity: str, query: str) -> dict:
    """Look up a vendor or purchase_order in the MOCK ERP. Fuzzy, case-insensitive."""
    try:
        if not isinstance(entity, str) or not isinstance(query, str) or not query.strip():
            return {"error": "entity and query must be non-empty strings", "source": SOURCE}
        kind = entity.strip().lower().replace(" ", "_").replace("-", "_")
        if kind in ("vendor", "vendors", "supplier"):
            names = [v["name"] for v in VENDORS]
            matches = [v for v in VENDORS if v["name"] in _best(query, names)]
            if not matches:
                return {"found": False, "entity": "vendor", "query": query, "source": SOURCE,
                        "message": f"No vendor matching '{query}' in the ERP"}
            return {"found": True, "entity": "vendor", "query": query, "source": SOURCE,
                    **matches[0], "matches": matches}
        if kind in ("purchase_order", "purchase_orders", "po", "purchaseorder"):
            q = query.strip().lower()
            matches = [p for p in PURCHASE_ORDERS
                       if q in p["po_number"].lower() or p["po_number"].lower() in q or q in p["vendor"].lower()]
            if not matches:
                return {"found": False, "entity": "purchase_order", "query": query, "source": SOURCE,
                        "message": f"No purchase order matching '{query}' in the ERP"}
            return {"found": True, "entity": "purchase_order", "query": query, "source": SOURCE,
                    **matches[0], "matches": matches}
        return {"error": "entity must be 'vendor' or 'purchase_order'", "source": SOURCE}
    except Exception as e:
        return {"error": f"erp_lookup failed: {type(e).__name__}", "source": SOURCE}
