-- Transactional outbox: events are written in the same transaction as the business change and relayed to Kafka
-- by OutboxRelay (at-least-once; consumers are idempotent on eventId).
CREATE TABLE invoice.outbox_events (
    id           BIGSERIAL PRIMARY KEY,
    event_id     UUID         NOT NULL UNIQUE,
    topic        VARCHAR(100) NOT NULL,
    event_key    VARCHAR(100) NOT NULL,
    payload      TEXT         NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);

-- the relay only ever scans rows that are still waiting
CREATE INDEX idx_outbox_unpublished ON invoice.outbox_events (id) WHERE published_at IS NULL;
