"""sql_query: read-only SQL over the invoice / payment / vendor / audit schemas.

Defence in depth, in order of importance:
  1. The database role (mcp_ro) only has SELECT on those schemas and nothing on `auth`. This is the real control.
  2. Session limits: read-only transaction, statement/lock/idle timeouts, small work_mem.
  3. Bounded results: server-side cursor, per-cell and total-payload caps (memory cannot blow up).
  4. The validator below: a best-effort denylist that gives agents fast, clear feedback.
"""
import json
import logging
import re
import threading
from datetime import date, datetime, time
from decimal import Decimal
from uuid import UUID

import psycopg2
from psycopg2 import pool as pg_pool

from app import config

log = logging.getLogger("sql_tool")

DEFAULT_LIMIT = 200
MAX_LIMIT = 1000
MAX_PARAMS = 20
MAX_QUERY_LEN = 10_000
MAX_COLUMNS = 64
MAX_CELL_CHARS = 2000
MAX_PAYLOAD_BYTES = 512 * 1024
FETCH_BATCH = 50
MAX_CONCURRENT = 4
POOL_MIN, POOL_MAX = 1, 5

# Keywords that have no place in a read-only query (word boundaries: updated_at is fine).
_BLOCKED_WORDS = (
    "insert update delete drop alter create truncate grant revoke copy call do execute "
    "merge vacuum analyze reindex cluster comment lock listen notify refresh set reset "
    "show into prepare deallocate declare fetch discard security import explain"
).split()
_BLOCKED_RE = re.compile(r"\b(" + "|".join(_BLOCKED_WORDS) + r")\b|\bfor\s+(update|share|no\s+key|key)\b")
# Schemas, catalogs and functions that read other schemas, files, the network, settings or run query strings.
_BLOCKED_OBJECTS_RE = re.compile(
    r"\b(auth|information_schema|pg_\w*|current_setting|set_config|lo_\w+|dblink\w*|txid_\w+|"
    r"\w*_to_xml\w*|\w*xmlschema\w*|xpath\w*|ts_stat|nextval|setval|currval|lastval|"
    r"has_\w+|inet_\w+|current_database|current_schemas?|to_reg\w+|reg(class|proc|procedure|oper|operator|"
    r"type|role|namespace|config|dictionary|collation)|generate_series_huge)\b"
)
_IDENT_CHAR = re.compile(r"[A-Za-z0-9_$]")


def _strip_literals(q: str) -> tuple[str | None, str | None]:
    """Replace '...' literals with '' and return (bare_text, error). E'..' / U&'..' strings are refused
    because their backslash escapes would make our view of the literal differ from PostgreSQL's."""
    out: list[str] = []
    i, n = 0, len(q)
    while i < n:
        c = q[i]
        if c == "'":
            prev = q[i - 1] if i else ""
            before = q[i - 2] if i > 1 else ""
            if prev in "eE" and not _IDENT_CHAR.match(before or " "):
                return None, "escape string literals are not allowed"
            if prev == "&" and before in "uU":
                return None, "unicode escape literals are not allowed"
            i += 1
            while True:
                if i >= n:
                    return None, "unterminated string literal"
                if q[i] == "'":
                    if i + 1 < n and q[i + 1] == "'":
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            out.append("''")
        else:
            out.append(c)
            i += 1
    return "".join(out), None


def validate_query(query: str) -> str | None:
    """Return None if the query is allowed, otherwise a short generic rejection reason
    (never echoes the offending input)."""
    if not isinstance(query, str) or not query.strip():
        return "query must be a non-empty string"
    q = query.strip()
    if len(q) > MAX_QUERY_LEN:
        return "query is too long"
    while q.endswith(";"):
        q = q[:-1].rstrip()
    bare, err = _strip_literals(q)
    if err:
        return err
    if not bare.isascii() or any(ord(ch) < 32 and ch not in "\t\n\r" for ch in bare):
        return "only plain ASCII SQL is allowed outside string literals"
    if '"' in bare or "\\" in bare or "$" in bare:
        return "quoted identifiers, backslashes and dollar quoting are not allowed"
    if "--" in bare or "/*" in bare or "*/" in bare:
        return "SQL comments are not allowed"
    if ";" in bare:
        return "only a single statement is allowed"
    low = bare.lower()
    if not re.match(r"^\s*(select|with)\b", low):
        return "query must start with SELECT or WITH"
    if _BLOCKED_RE.search(low):
        return "write, DDL or session-control keywords are not allowed (read-only queries only)"
    if _BLOCKED_OBJECTS_RE.search(low):
        return "system catalogs, other schemas and helper functions are not allowed (only invoice, payment, vendor, audit)"
    return None


def validate_params(params) -> str | None:
    if params is None:
        return None
    if not isinstance(params, (list, tuple)):
        return "params must be a list"
    if len(params) > MAX_PARAMS:
        return f"at most {MAX_PARAMS} params are allowed"
    for p in params:
        if not (p is None or isinstance(p, (str, int, float, bool))):
            return "params must be scalars (string, number, boolean or null)"
        if isinstance(p, str) and len(p) > MAX_CELL_CHARS:
            return "a param value is too long"
    return None


# ── result shaping ────────────────────────────────────────────────────────────
_PASSTHROUGH_OIDS = {16, 20, 21, 23, 26, 700, 701, 1082, 1083, 1114, 1184, 1186, 1266, 1700, 2950}
_TEXT_OIDS = {18, 19, 25, 1042, 1043}
_JSON_OIDS = {114, 3802}
_BYTEA_OID = 17


def _column_expr(i: int, oid: int) -> str:
    """Outer-select expression that bounds the size of one cell on the SERVER (before it is sent)."""
    c, n = f"c{i}", MAX_CELL_CHARS
    if oid in _PASSTHROUGH_OIDS:
        return c
    if oid in _TEXT_OIDS:
        return f"left({c}::text, {n + 1})"
    if oid in _JSON_OIDS:
        return f"CASE WHEN length({c}::text) > {n} THEN to_jsonb(left({c}::text, {n + 1})) ELSE {c}::jsonb END"
    if oid == _BYTEA_OID:
        return f"'<' || octet_length({c}) || ' bytes>'"
    return f"left({c}::text, {n + 1})"  # arrays, enums, ranges, anything else -> bounded text


def _jsonable(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (datetime, date, time)):
        return v.isoformat()
    if isinstance(v, UUID):
        return str(v)
    if isinstance(v, (bytes, bytearray, memoryview)):
        return f"<{len(bytes(v))} bytes>"
    if isinstance(v, str):
        return v if len(v) <= MAX_CELL_CHARS else v[:MAX_CELL_CHARS] + "...[truncated]"
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    return v


# ── connections ───────────────────────────────────────────────────────────────
_pool: pg_pool.ThreadedConnectionPool | None = None
_pool_lock = threading.Lock()
_slots = threading.BoundedSemaphore(MAX_CONCURRENT)


def _get_pool() -> pg_pool.ThreadedConnectionPool:
    global _pool
    with _pool_lock:
        if _pool is None:
            _pool = pg_pool.ThreadedConnectionPool(POOL_MIN, POOL_MAX, config.POSTGRES_URL, connect_timeout=5)
        return _pool


def _execute(q: str, limit: int, params) -> dict:
    p = _get_pool()
    conn = p.getconn()
    discard = False
    try:
        conn.set_session(readonly=True, autocommit=False)
        args = list(params) if params else None
        with conn.cursor() as cur:
            cur.execute(
                "SET LOCAL statement_timeout = '5s'; SET LOCAL lock_timeout = '2s'; "
                "SET LOCAL idle_in_transaction_session_timeout = '15s'; SET LOCAL work_mem = '4MB'; "
                "SET LOCAL standard_conforming_strings = on; "
                "SET LOCAL search_path = invoice, payment, vendor, audit")
            # Probe (LIMIT 0, executes nothing) to learn column types, so each cell can be bounded server-side.
            cur.execute(f"SELECT * FROM ({q}) AS probe LIMIT 0", args)
            desc = cur.description
            if len(desc) > MAX_COLUMNS:
                return {"error": f"too many columns (max {MAX_COLUMNS})"}
            columns = [d[0] for d in desc]
            aliases = ", ".join(f"c{i}" for i in range(len(desc)))
            select = ", ".join(_column_expr(i, d[1]) for i, d in enumerate(desc))
            sql = f"SELECT {select} FROM ({q}) AS t({aliases}) LIMIT {limit + 1}"
        rows, size, truncated = [], 0, False
        # Named cursor = server-side: rows are streamed in small batches instead of buffered by execute().
        with conn.cursor(name="mcp_sql") as cur:
            cur.itersize = FETCH_BATCH
            cur.execute(sql, args)
            while not truncated:
                batch = cur.fetchmany(FETCH_BATCH)
                if not batch:
                    break
                for r in batch:
                    if len(rows) >= limit:
                        truncated = True
                        break
                    row = [_jsonable(v) for v in r]
                    size += len(json.dumps(row, default=str))
                    if size > MAX_PAYLOAD_BYTES:
                        truncated = True
                        break
                    rows.append(row)
        return {"columns": columns, "rows": rows, "row_count": len(rows), "truncated": truncated}
    except psycopg2.InterfaceError:
        discard = True
        raise
    except psycopg2.OperationalError:
        discard = True
        raise
    finally:
        try:
            conn.rollback()
        except Exception:
            discard = True
        p.putconn(conn, close=discard or bool(conn.closed))


def sql_query(query: str, limit: int = DEFAULT_LIMIT, params: list | None = None) -> dict:
    """Run a read-only SELECT/WITH query (schemas invoice, payment, vendor, audit; unqualified names
    resolve in that order). Bind ALL values through `params` (positional %s placeholders; write a literal
    percent as %% when params are given). Returns {columns, rows, row_count, truncated}."""
    try:
        reason = validate_query(query) or validate_params(params)
        if reason:
            return {"error": f"query rejected: {reason}"}
        try:
            limit = max(1, min(int(limit), MAX_LIMIT))
        except (TypeError, ValueError):
            limit = DEFAULT_LIMIT
        q = query.strip().rstrip(";").rstrip()
        if not _slots.acquire(blocking=False):
            return {"error": "sql_query busy: too many concurrent queries, retry shortly"}
        try:
            return _execute(q, limit, params)
        finally:
            _slots.release()
    except psycopg2.Error as e:
        # Raw PG text can leak schema details: log it, return only the class.
        log.warning("sql_query failed: %s: %s", type(e).__name__, str(e).strip()[:500])
        return {"error": "query failed", "error_class": type(e).__name__}
    except Exception as e:
        log.exception("sql_query unexpected failure")
        return {"error": "query failed", "error_class": type(e).__name__}
