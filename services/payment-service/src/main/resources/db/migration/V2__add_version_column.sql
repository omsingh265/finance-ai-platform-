-- Optimistic locking (@Version): two concurrent retries of one failed payment cannot both succeed.
ALTER TABLE payment.payments ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
