package com.financeai.invoice.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Duration;
import java.util.List;
import java.util.Map;

/** JDBC access to the outbox table. {@link #add} joins the caller's transaction, so event and data commit together. */
@Repository
public class OutboxStore {

    static final String TABLE = "invoice.outbox_events";

    public record Row(long id, String topic, String key, String payload) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public OutboxStore(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** @param envelope the platform event envelope; its {@code eventId} becomes the unique row key */
    public void add(String topic, String key, Map<String, Object> envelope) {
        String payload;
        try {
            payload = json.writeValueAsString(envelope);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialise " + topic + " event", e);
        }
        jdbc.update("INSERT INTO " + TABLE + " (event_id, topic, event_key, payload) VALUES (?::uuid, ?, ?, ?)",
                String.valueOf(envelope.get("eventId")), topic, key, payload);
    }

    /** Oldest unpublished rows, locked so a second relay instance skips them. Call inside a transaction. */
    public List<Row> lockBatch(int limit) {
        return jdbc.query("SELECT id, topic, event_key, payload FROM " + TABLE
                        + " WHERE published_at IS NULL ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED",
                (rs, n) -> new Row(rs.getLong("id"), rs.getString("topic"), rs.getString("event_key"), rs.getString("payload")),
                limit);
    }

    public void markPublished(List<Long> ids) {
        if (ids.isEmpty()) return;
        jdbc.update("UPDATE " + TABLE + " SET published_at = now() WHERE id = ANY (?)",
                ps -> ps.setArray(1, ps.getConnection().createArrayOf("bigint", ids.toArray())));
    }

    public int purgePublishedOlderThan(Duration age) {
        return jdbc.update("DELETE FROM " + TABLE + " WHERE published_at IS NOT NULL AND published_at < now() - make_interval(secs => ?)",
                age.toSeconds());
    }

    public long pendingCount() {
        Long n = jdbc.queryForObject("SELECT count(*) FROM " + TABLE + " WHERE published_at IS NULL", Long.class);
        return n == null ? 0 : n;
    }
}
