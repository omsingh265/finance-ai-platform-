package com.financeai.audit.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.TextNode;
import com.financeai.audit.domain.AuditLog;
import com.financeai.audit.infrastructure.persistence.AuditLogRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

/** Turns any Kafka message into an audit row. Tolerant: never rejects a message. */
@Slf4j
@Service
@RequiredArgsConstructor
public class AuditRecorder {

    private final AuditLogRepository repo;
    private final ObjectMapper mapper;

    /**
     * @param fallbackId deterministic id (topic-partition-offset) used when the message carries no eventId,
     *                   so a redelivered raw message is still deduplicated
     * @return true if a new row was written, false if it was a duplicate
     */
    public boolean record(String topic, String key, String message, String fallbackId) {
        AuditLog entry = parse(topic, key, message, fallbackId);
        if (repo.existsByEventId(entry.getEventId())) {
            log.debug("Duplicate eventId {} ignored", entry.getEventId());
            return false;
        }
        try {
            repo.save(entry);
            return true;
        } catch (DataIntegrityViolationException dup) {
            log.debug("Duplicate eventId {} ignored (race)", entry.getEventId());
            return false;
        }
    }

    public AuditLog parse(String topic, String key, String message, String fallbackId) {
        JsonNode root = null;
        try {
            root = mapper.readTree(message);
        } catch (Exception ignored) {
            // not JSON at all: recorded as raw text below
        }

        boolean envelope = root != null && root.isObject() && (root.hasNonNull("eventId") || root.hasNonNull("eventType"));
        if (!envelope) {
            return AuditLog.builder()
                    .eventId(cut(fallbackId, 100)).eventType(cut(topic, 100)).entityType("UNKNOWN").entityId(cut(key, 100))
                    .topic(cut(topic, 100))
                    .payload(root != null ? root : new TextNode(String.valueOf(message)))
                    .occurredAt(OffsetDateTime.now())
                    .build();
        }
        return AuditLog.builder()
                .eventId(cut(text(root, "eventId", fallbackId), 100))
                .eventType(cut(text(root, "eventType", topic), 100))
                .entityType(cut(text(root, "entityType", "UNKNOWN"), 50))
                .entityId(cut(text(root, "entityId", key), 100))
                .actor(cut(text(root, "actor", null), 255))
                .topic(cut(topic, 100))
                .payload(root.has("data") ? root.get("data") : root)
                .occurredAt(parseTime(text(root, "occurredAt", null)))
                .build();
    }

    /** Column sizes are fixed; an oversized header field must not turn into a poison message. */
    private static String cut(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }

    private static String text(JsonNode n, String field, String fallback) {
        JsonNode v = n.get(field);
        return v == null || v.isNull() || v.asText().isBlank() ? fallback : v.asText();
    }

    private static OffsetDateTime parseTime(String s) {
        if (s == null) return OffsetDateTime.now();
        try {
            return OffsetDateTime.parse(s);
        } catch (Exception e) {
            try {
                return Instant.parse(s).atOffset(ZoneOffset.UTC);
            } catch (Exception e2) {
                return OffsetDateTime.now();
            }
        }
    }
}
