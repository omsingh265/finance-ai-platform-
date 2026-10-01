CREATE SCHEMA IF NOT EXISTS notification;

CREATE TABLE IF NOT EXISTS notification.notifications (
    id           BIGSERIAL PRIMARY KEY,
    channel      VARCHAR(20)  NOT NULL,              -- IN_APP | EMAIL
    recipient    VARCHAR(255) NOT NULL,              -- 'ALL' for in-app broadcast
    title        VARCHAR(255) NOT NULL,
    message      TEXT         NOT NULL,
    severity     VARCHAR(20)  NOT NULL DEFAULT 'INFO',
    entity_type  VARCHAR(50),
    entity_id    VARCHAR(100),
    is_read      BOOLEAN      NOT NULL DEFAULT FALSE,
    event_id     VARCHAR(100),                       -- source Kafka event (NULL for manually sent mail)
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uq_notification_event_channel UNIQUE (event_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_notifications_unread  ON notification.notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notification.notifications(created_at DESC);
