CREATE SCHEMA IF NOT EXISTS payment;

CREATE TABLE IF NOT EXISTS payment.payments (
    id              BIGSERIAL PRIMARY KEY,
    invoice_id      BIGINT        NOT NULL UNIQUE,   -- one payment per invoice => idempotent consumer
    invoice_number  VARCHAR(100),
    vendor_name     VARCHAR(255),
    amount          NUMERIC(14,2) NOT NULL,
    currency        VARCHAR(3)    NOT NULL DEFAULT 'USD',
    status          VARCHAR(20)   NOT NULL,
    reference       VARCHAR(40)   UNIQUE,
    failure_reason  TEXT,
    processed_by    VARCHAR(255),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_payments_status ON payment.payments(status);
