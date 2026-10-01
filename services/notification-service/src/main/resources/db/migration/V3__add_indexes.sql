CREATE INDEX IF NOT EXISTS idx_notifications_created_desc ON notification.notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_read_created ON notification.notifications (is_read, created_at DESC);
