CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- list screens: filter by status, newest first
CREATE INDEX IF NOT EXISTS idx_invoices_status_created ON invoice.invoices (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_created        ON invoice.invoices (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_vendor_number  ON invoice.invoices (vendor_id, invoice_number);
-- duplicate detection by name/number (case-insensitive)
CREATE INDEX IF NOT EXISTS idx_invoices_lower_vendor_number
    ON invoice.invoices (lower(vendor_name), lower(invoice_number));
CREATE INDEX IF NOT EXISTS idx_invoices_risk_level ON invoice.invoices (risk_level);
-- LIKE '%x%' search
CREATE INDEX IF NOT EXISTS idx_invoices_number_trgm
    ON invoice.invoices USING gin (lower(invoice_number) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_invoices_vendor_trgm
    ON invoice.invoices USING gin (lower(vendor_name) public.gin_trgm_ops);
-- stats: stale APPROVED invoices
CREATE INDEX IF NOT EXISTS idx_invoices_approved_at ON invoice.invoices (approved_at) WHERE status = 'APPROVED';
