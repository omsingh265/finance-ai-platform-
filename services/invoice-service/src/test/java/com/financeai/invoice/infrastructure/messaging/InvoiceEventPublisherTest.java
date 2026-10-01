package com.financeai.invoice.infrastructure.messaging;

import com.financeai.invoice.application.InvoiceEvent;
import org.junit.jupiter.api.Test;
import org.apache.kafka.common.KafkaException;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class InvoiceEventPublisherTest {

    @Test
    @SuppressWarnings("unchecked")
    void brokerFailureDoesNotSurfaceToCaller() {
        KafkaTemplate<String, Object> template = mock(KafkaTemplate.class);
        when(template.send(anyString(), anyString(), any())).thenThrow(new KafkaException("broker down"));
        var publisher = new InvoiceEventPublisher(template);
        assertDoesNotThrow(() -> publisher.onInvoiceEvent(new InvoiceEvent("invoice.created", "u", 1L, Map.of())));
        verify(template).send(anyString(), anyString(), any());
    }

    @Test
    void envelopeKeepsContractShape() {
        var env = InvoiceEventPublisher.envelope(new InvoiceEvent("invoice.created", "u@x.com", 9L, Map.of("id", 9)));
        assertEquals(java.util.List.of("eventId", "eventType", "occurredAt", "actor", "entityType", "entityId", "data"),
                new java.util.ArrayList<>(env.keySet()));
        assertEquals("INVOICE", env.get("entityType"));
    }
}
