-- Read state is per user. A notification is read for a user when a row exists here, or when the legacy
-- global notifications.is_read flag is set (old rows, and EMAIL rows which are an outbox, never unread).
CREATE TABLE IF NOT EXISTS notification.notification_reads (
    notification_id BIGINT       NOT NULL REFERENCES notification.notifications(id) ON DELETE CASCADE,
    user_email      VARCHAR(255) NOT NULL,
    read_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (notification_id, user_email)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification.notification_reads (user_email);
