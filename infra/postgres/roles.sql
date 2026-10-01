-- Least-privilege database roles. Idempotent; applied by scripts/bootstrap-db.sh after Postgres is up.
--   fap          owner + Flyway migration user (DDL)
--   svc_<name>   runtime user of one service: DML on its own schema only (audit: INSERT/SELECT only)
--   mcp_ro       read-only user for the AI SQL tool: SELECT on invoice/payment/vendor/audit, nothing on auth
-- psql variables expected: db_pw, svc_pw, mcp_pw
\set ON_ERROR_STOP on

SELECT format('ALTER ROLE fap PASSWORD %L', :'db_pw') \gexec

SELECT format('CREATE ROLE %I LOGIN', r)
FROM unnest(ARRAY['svc_auth','svc_vendor','svc_invoice','svc_payment','svc_audit','svc_notification','mcp_ro']) r
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

SELECT format('ALTER ROLE %I PASSWORD %L', r, :'svc_pw')
FROM unnest(ARRAY['svc_auth','svc_vendor','svc_invoice','svc_payment','svc_audit','svc_notification']) r \gexec
SELECT format('ALTER ROLE mcp_ro PASSWORD %L', :'mcp_pw') \gexec

ALTER ROLE mcp_ro SET default_transaction_read_only = on;
ALTER ROLE mcp_ro SET statement_timeout = '5s';
ALTER ROLE mcp_ro SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE mcp_ro SET search_path = invoice, payment, vendor, audit;
ALTER ROLE mcp_ro CONNECTION LIMIT 10;
ALTER ROLE mcp_ro SET temp_file_limit = '64MB';   -- bounds disk spill of runaway set-returning queries

DO $$
DECLARE m record;
BEGIN
  FOR m IN SELECT * FROM (VALUES
      ('auth','svc_auth'), ('vendor','svc_vendor'), ('invoice','svc_invoice'),
      ('payment','svc_payment'), ('audit','svc_audit'), ('notification','svc_notification')) v(s, r)
  LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', m.s);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', m.s, m.r);
    IF m.s = 'audit' THEN   -- the audit trail is append-only even for its own service
      EXECUTE format('GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA %I TO %I', m.s, m.r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE fap IN SCHEMA %I GRANT SELECT, INSERT ON TABLES TO %I', m.s, m.r);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', m.s, m.r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE fap IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', m.s, m.r);
    END IF;
    EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO %I', m.s, m.r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE fap IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO %I', m.s, m.r);
  END LOOP;

  FOR m IN SELECT unnest(ARRAY['invoice','payment','vendor','audit']) AS s LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO mcp_ro', m.s);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO mcp_ro', m.s);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE fap IN SCHEMA %I GRANT SELECT ON TABLES TO mcp_ro', m.s);
  END LOOP;
END $$;

-- nobody but the owner creates objects in public; mcp_ro must not see the auth schema at all
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA auth FROM mcp_ro;
