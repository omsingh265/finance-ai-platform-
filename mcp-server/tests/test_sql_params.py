import pytest

from app.tools import sql_tool
from app.tools.sql_tool import sql_query, validate_params


@pytest.mark.parametrize("p", [None, [], ["a", 1, 2.5, True, None], list(range(20))])
def test_params_ok(p):
    assert validate_params(p) is None


@pytest.mark.parametrize("p", ["abc", {"a": 1}, [[1]], [{"a": 1}], [b"x"], list(range(21)), ["x" * 2001]])
def test_params_rejected(p):
    assert validate_params(p) is not None


def test_bad_params_rejected_before_touching_db(monkeypatch):
    monkeypatch.setattr(sql_tool, "_execute", lambda *a: pytest.fail("must not reach the DB"))
    assert "error" in sql_query("select * from vendor.vendors where id = %s", params=[[1]])


def test_rejected_query_does_not_reach_db(monkeypatch):
    monkeypatch.setattr(sql_tool, "_execute", lambda *a: pytest.fail("must not reach the DB"))
    assert sql_query("select schema_to_xml('auth',true,false,'')")["error"].startswith("query rejected")


def test_limit_is_clamped_and_params_passed(monkeypatch):
    seen = {}
    monkeypatch.setattr(sql_tool, "_execute", lambda q, limit, params: seen.update(q=q, limit=limit, params=params) or {})
    sql_query("select 1 where 1 = %s;", limit=10**9, params=[1])
    assert seen == {"q": "select 1 where 1 = %s", "limit": sql_tool.MAX_LIMIT, "params": [1]}
    sql_query("select 1", limit="junk")
    assert seen["limit"] == sql_tool.DEFAULT_LIMIT and seen["params"] is None


def test_db_errors_are_generic(monkeypatch):
    import psycopg2

    def boom(*a):
        raise psycopg2.errors.UndefinedTable('relation "auth.users" does not exist')
    monkeypatch.setattr(sql_tool, "_execute", boom)
    r = sql_query("select * from vendor.nope")
    assert r == {"error": "query failed", "error_class": "UndefinedTable"}


def test_busy_when_all_slots_taken(monkeypatch):
    taken = [sql_tool._slots.acquire(blocking=False) for _ in range(sql_tool.MAX_CONCURRENT)]
    try:
        assert "busy" in sql_query("select 1")["error"]
    finally:
        for _ in filter(None, taken):
            sql_tool._slots.release()
    monkeypatch.setattr(sql_tool, "_execute", lambda *a: {"ok": 1})
    assert sql_query("select 1") == {"ok": 1}


def test_cell_is_capped_in_python():
    v = sql_tool._jsonable("x" * 10_000)
    assert len(v) < 2100 and v.endswith("[truncated]")


def test_column_expressions_bound_cells():
    assert sql_tool._column_expr(0, 23) == "c0"                      # int4 passthrough
    assert "left(c1::text" in sql_tool._column_expr(1, 25)           # text
    assert "left(c2::text" in sql_tool._column_expr(2, 1009)         # text[] -> bounded text
    assert "octet_length(c3)" in sql_tool._column_expr(3, 17)        # bytea never shipped
