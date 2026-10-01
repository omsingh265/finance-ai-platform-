-- Optimistic locking (@Version) for concurrent approve / reject / analysis / payment writes.
ALTER TABLE invoice.invoices ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
