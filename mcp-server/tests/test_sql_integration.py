"""Integration tests against a REAL Postgres using the read-only role. Skipped unless MCP_IT_POSTGRES_URL is set, e.g.

  docker run --rm --network fap-network -e MCP_IT_POSTGRES_URL=postgresql://mcp_ro:$MCP_DB_PASSWORD@postgres:5432/finance_platform \\
      fap-mcp-server-test python -m pytest -q tests/test_sql_integration.py
"""
import os
import time

import pytest

from app import config
from app.tools import sql_tool

URL = os.environ.get("MCP_IT_POSTGRES_URL")
pytestmark = pytest.mark.skipif(not URL, reason="set MCP_IT_POSTGRES_URL to run integration tests")


@pytest.fixture(autouse=True)
def _db(monkeypatch):
    monkeypatch.setattr(config, "POSTGRES_URL", URL)
    monkeypatch.setattr(sql_tool, "_pool", None)


def test_happy_path_and_params():
    r = sql_tool.sql_query("select id, name from vendor.vendors where name ilike %s and 1 = %s order by id", params=["%a%", 1])
    assert r["columns"] == ["id", "name"] and r["row_count"] == len(r["rows"]) and not r["truncated"]
    assert sql_tool.sql_query("select '100%' as pct")["rows"] == [["100%"]]
    assert sql_tool.sql_query("select %s::text as v", params=["it's; \"x\" $$"])["rows"] == [["it's; \"x\" $$"]]


def test_row_limit_streams_and_stops_early():
    t = time.time()
    r = sql_tool.sql_query("select generate_series(1,100000000) as g", limit=5)
    assert r["row_count"] == 5 and r["truncated"] and time.time() - t < 3


def test_generate_series_bomb_in_from_is_bounded_by_timeout():
    # A set-returning function in FROM is materialised by PostgreSQL itself, so this cannot stream;
    # the 5s statement_timeout ends it with a generic error. The point: no OOM, no hang, bounded time.
    t = time.time()
    r = sql_tool.sql_query("select g from generate_series(1,100000000) g", limit=5)
    assert time.time() - t < 10
    assert (r.get("row_count") == 5) or r == {"error": "query failed", "error_class": "QueryCanceled"}


def test_payload_cap():
    r = sql_tool.sql_query("select g, repeat('x', 1900) from generate_series(1,1000) g", limit=1000)
    assert r["truncated"] and r["row_count"] < 1000
    assert len(str(r["rows"])) < 600_000


def test_huge_cell_is_truncated_server_side():
    r = sql_tool.sql_query("select repeat('x',500000000) as big")
    assert "error" not in r, r
    assert len(r["rows"][0][0]) < 2100 and r["rows"][0][0].endswith("[truncated]")


def test_timeout_is_generic():
    r = sql_tool.sql_query("select count(*) from generate_series(1,1000000000)")
    assert r == {"error": "query failed", "error_class": "QueryCanceled"}


def test_db_privilege_is_the_real_control():
    # Bypass the validator on purpose: the role itself must be unable to read auth or write anything.
    for q in ("select * from auth.users", "select schema_to_xml('auth',true,false,'')"):
        with pytest.raises(Exception) as ei:
            sql_tool._execute(q, 10, None)
        assert "permission denied" in str(ei.value).lower() or "InsufficientPrivilege" in type(ei.value).__name__
    with pytest.raises(Exception):
        sql_tool._execute("select 1 from (select 1) x where (select count(*) from (delete from vendor.vendors returning 1) d) = 0", 1, None)


def test_writes_fail_even_if_validator_were_bypassed():
    import psycopg2
    with pytest.raises(psycopg2.Error):
        sql_tool._execute("select * from (update vendor.vendors set name = name returning 1) u", 1, None)


def test_concurrency_cap_returns_busy():
    import concurrent.futures as cf
    slow = "select count(*) from generate_series(1,20000000)"
    with cf.ThreadPoolExecutor(10) as ex:
        res = list(ex.map(lambda _: sql_tool.sql_query(slow), range(10)))
    assert any(r.get("error", "").startswith("sql_query busy") for r in res)
