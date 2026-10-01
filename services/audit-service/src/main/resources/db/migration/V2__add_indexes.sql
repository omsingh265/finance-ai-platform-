-- V1 already created idx_audit_event_type and idx_audit_occurred_at; IF NOT EXISTS keeps this idempotent.
-- The append-only trigger from V1 is untouched.
CREATE INDEX IF NOT EXISTS idx_audit_entity_time
    ON audit.audit_logs (entity_type, entity_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_event_type  ON audit.audit_logs (event_type);
CREATE INDEX IF NOT EXISTS idx_audit_occurred_at ON audit.audit_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor       ON audit.audit_logs (actor);
-- the composite above supersedes the plain (entity_type, entity_id) index
DROP INDEX IF EXISTS audit.idx_audit_entity;
