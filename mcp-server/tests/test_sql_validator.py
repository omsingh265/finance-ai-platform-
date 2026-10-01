import pytest

from app.tools.sql_tool import validate_query

ALLOWED = [
    "select id, name, status from vendor.vendors",
    "SELECT * FROM invoice.invoices WHERE status = 'PENDING' ORDER BY created_at DESC;",
    "with t as (select vendor_name, sum(total_amount) s from invoice.invoices group by 1) select * from t",
    "select 'drop table x; -- not really' as note",          # keywords inside literals are harmless
    "select updated_at, created_at from invoice.invoices",   # column names containing keywords
    "select count(*) from payment.payments p join invoice.invoices i on i.id = p.invoice_id",
    "select * from audit.audit_events where payload::text ilike '%auth%'",
    "select * from vendor.vendors where name = 'O''Brien; \"Sons\" \\ $$ -- /* x */'",   # odd characters in VALUES
    "select * from vendor.vendors where name = %s and id = %s",                          # params placeholders
    "select 'e' as e, 'u&' as u",                                                         # e / u& inside literals
    "select substring(name from 1 for 3) from vendor.vendors",
    "select count(*) filter (where status = 'PAID') from invoice.invoices",
]
BLOCKED = [
    "",
    "   ",
    "drop table vendor.vendors",
    "delete from vendor.vendors",
    "select 1; select 2",
    "select 1; drop table vendor.vendors",
    "select * from auth.users",
    "select * from AUTH.users",
    "select * from pg_catalog.pg_tables",
    "select * from pg_user",
    "select * from information_schema.tables",
    "select pg_read_file('/etc/passwd')",
    "select pg_sleep(10)",
    "select current_setting('data_directory')",
    "select set_config('x','y',false)",
    "copy vendor.vendors to stdout",
    "select 1 -- comment",
    "select /* hi */ 1",
    "select * from \"auth\".users",
    "select * into newtbl from vendor.vendors",
    "insert into vendor.vendors values (1)",
    "update vendor.vendors set name='x'",
    "explain select 1",
    "select lo_import('/etc/passwd')",
    "select * from dblink('x','y') as t(a int)",
    "select $$a$$",
    "select 'unterminated",
    "with d as (delete from vendor.vendors returning *) select * from d",
    # xml-export functions dump whole schemas / arbitrary queries
    "SELECT schema_to_xml('auth',true,false,'')",
    "select database_to_xml(true,true,'')",
    "select database_to_xmlschema(true,true,'')",
    "select schema_to_xml_and_xmlschema('auth',true,false,'')",
    "select table_to_xml('auth.users'::regclass,true,false,'')",
    "select query_to_xml('select * from auth.users',true,false,'')",
    "select query_to_xml_and_xmlschema('select 1',true,false,'')",
    "select cursor_to_xml('c',1,true,false,'')",
    "select xpath('/a', 'x'::xml)",
    "select ts_stat('select 1')",
    # catalogs, settings, files, network, sequences
    "select pg_sleep(1)",
    "select generate_series(1,2) from pg_class",
    "select version(), current_database()",
    "select inet_server_addr()",
    "select has_table_privilege('auth.users','select')",
    "select 'auth.users'::regclass",
    "select to_regclass('auth.users')",
    "select nextval('x')",
    "select lo_get(1)",
    "select current_setting('x')",
    # session control / writes / locking
    "set role fap",
    "select 1; set role fap",
    "reset all",
    "select * from vendor.vendors for update",
    "select * from vendor.vendors for share",
    "explain analyze select 1",
    "with x as (select 1) insert into vendor.vendors select * from x",
    "select 1 into outfile",
    # multi-statement, comments, quoting tricks
    "select 1;select 2",
    "select 1 ; ; select 2",
    "select 1 /* c */",
    "select 1 -- c",
    "select $1",
    "select $tag$x$tag$",
    "select U&'\\0061'",
    "select E'\\x41'",
    "select e'a'",
    "select 'a'||E'\\''; drop table x; --'",
    "select \"a\" from vendor.vendors",
    "select 1 from U&\"au\\0074h\".users",
    "select name\\ from vendor.vendors",
    # unicode / control characters outside literals
    "select \uff53elect 1",
    "select 1\u2028; drop table x",
    "select\x0b1",
    "select * from \u0430uth.users",
    "select 1\x00",
    "x" * 20000,
]


@pytest.mark.parametrize("q", ALLOWED)
def test_allowed(q):
    assert validate_query(q) is None


@pytest.mark.parametrize("q", BLOCKED)
def test_blocked(q):
    assert validate_query(q) is not None


def test_non_string():
    assert validate_query(None) is not None


def test_error_messages_do_not_echo_input():
    reason = validate_query("select schema_to_xml('auth_secret_marker',true,false,'')")
    assert reason and "auth_secret_marker" not in reason and "schema_to_xml" not in reason


def test_literal_with_semicolon_and_quotes_is_one_statement():
    assert validate_query("select 'a;b', 'it''s; ok'") is None
