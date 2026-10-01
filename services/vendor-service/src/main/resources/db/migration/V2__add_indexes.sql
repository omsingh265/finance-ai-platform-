CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- list screen: newest first, filtered by status
CREATE INDEX IF NOT EXISTS idx_vendors_status_created ON vendor.vendors (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendors_created        ON vendor.vendors (created_at DESC);
-- LOWER(name) LIKE '%x%' / LOWER(email) LIKE '%x%' search
CREATE INDEX IF NOT EXISTS idx_vendors_name_trgm  ON vendor.vendors USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_vendors_email_trgm ON vendor.vendors USING gin (lower(email) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_vendors_lower_category ON vendor.vendors (lower(category));
