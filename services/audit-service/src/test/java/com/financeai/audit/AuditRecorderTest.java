package com.financeai.audit;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.audit.application.AuditRecorder;
import com.financeai.audit.domain.AuditLog;
import com.financeai.audit.infrastructure.persistence.AuditLogRepository;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AuditRecorderTest {

    AuditLogRepository repo = mock(AuditLogRepository.class);
    AuditRecorder recorder = new AuditRecorder(repo, new ObjectMapper());

    static final String ENVELOPE = "{\"eventId\":\"e-1\",\"eventType\":\"vendor.created\","
            + "\"occurredAt\":\"2026-10-01T10:15:30.123Z\",\"actor\":\"admin@financeai.com\","
            + "\"entityType\":\"VENDOR\",\"entityId\":\"9\",\"data\":{\"id\":9,\"name\":\"Acme\"}}";

    @Test
    void parsesEnvelope() {
        AuditLog a = recorder.parse("vendor.created", "9", ENVELOPE, "raw-x");
        assertEquals("e-1", a.getEventId());
        assertEquals("vendor.created", a.getEventType());
        assertEquals("VENDOR", a.getEntityType());
        assertEquals("9", a.getEntityId());
        assertEquals("admin@financeai.com", a.getActor());
        assertTrue(a.getPayload().isObject());
        assertEquals("Acme", a.getPayload().get("name").asText());
        assertEquals(2026, a.getOccurredAt().getYear());
    }

    @Test
    void nonEnvelopeJsonIsRecordedRaw() {
        AuditLog a = recorder.parse("payment.failed", "k", "{\"foo\":1}", "raw-payment.failed-0-5");
        assertEquals("raw-payment.failed-0-5", a.getEventId());
        assertEquals("payment.failed", a.getEventType());
        assertEquals("UNKNOWN", a.getEntityType());
        assertEquals(1, a.getPayload().get("foo").asInt());
    }

    @Test
    void nonJsonIsRecordedAsTextPayload() {
        AuditLog a = recorder.parse("vendor.updated", null, "hello world", "raw-1");
        assertEquals("UNKNOWN", a.getEntityType());
        assertEquals("hello world", a.getPayload().asText());
    }

    @Test
    void duplicateEventIdIsIgnored() {
        when(repo.existsByEventId("e-1")).thenReturn(true);
        assertFalse(recorder.record("vendor.created", "9", ENVELOPE, "raw"));
        verify(repo, never()).save(any());
    }

    @Test
    void newEventIsSaved() {
        assertTrue(recorder.record("vendor.created", "9", ENVELOPE, "raw"));
        verify(repo).save(any(AuditLog.class));
    }

    @Test
    void oversizedFieldsAreTruncatedToColumnWidth() {
        String huge = "x".repeat(500);
        String msg = "{\"eventId\":\"" + huge + "\",\"eventType\":\"" + huge + "\",\"entityType\":\"" + huge
                + "\",\"entityId\":\"" + huge + "\",\"actor\":\"" + huge + "\",\"data\":{}}";
        AuditLog a = recorder.parse("vendor.created", "k", msg, "raw");
        assertEquals(100, a.getEventId().length());
        assertEquals(100, a.getEventType().length());
        assertEquals(50, a.getEntityType().length());
        assertEquals(100, a.getEntityId().length());
        assertEquals(255, a.getActor().length());
    }
}
