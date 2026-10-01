"""rag_search: policy retrieval via ai-service."""
import httpx

from app import config


def rag_search(query: str, top_k: int = 4) -> dict:
    """Semantic search over the policy knowledge base. Returns {results:[{text,source,score}]}."""
    try:
        if not isinstance(query, str) or not query.strip():
            return {"error": "query must be a non-empty string"}
        try:
            top_k = max(1, min(int(top_k), 20))
        except (TypeError, ValueError):
            top_k = 4
        try:
            r = httpx.post(f"{config.AI_SERVICE_URL}/ai/rag/search",
                           json={"query": query[:2000], "top_k": top_k},
                           headers={"X-Internal-Token": config.INTERNAL_TOKEN}, timeout=30)
        except httpx.HTTPError as e:
            return {"error": f"ai-service unavailable: {type(e).__name__}"}
        if r.status_code >= 400:
            return {"error": f"ai-service returned HTTP {r.status_code}"}
        return r.json()
    except Exception as e:
        return {"error": f"rag_search failed: {type(e).__name__}"}
