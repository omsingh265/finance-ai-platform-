CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payment.payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_created        ON payment.payments (created_at DESC);
