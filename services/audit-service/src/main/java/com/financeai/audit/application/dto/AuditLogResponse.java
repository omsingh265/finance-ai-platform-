package com.financeai.audit.application.dto;

import com.fasterxml.jackson.databind.JsonNode;
import com.financeai.audit.domain.AuditLog;

import java.time.OffsetDateTime;

public record AuditLogResponse(Long id, String eventId, String eventType, String entityType, String entityId,
                               String actor, String topic, JsonNode payload,
                               OffsetDateTime occurredAt, OffsetDateTime recordedAt) {

    public static AuditLogResponse from(AuditLog a) {
        return new AuditLogResponse(a.getId(), a.getEventId(), a.getEventType(), a.getEntityType(), a.getEntityId(),
                a.getActor(), a.getTopic(), a.getPayload(), a.getOccurredAt(), a.getRecordedAt());
    }
}
