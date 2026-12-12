package com.financeai.invoice.infrastructure.messaging;

import com.financeai.invoice.application.InvoiceEvent;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class InvoiceEventPublisherTest {

    @Test
    @SuppressWarnings("unchecked")
    void eventGoesToTheOutboxNotStraightToKafka() {
        var outbox = mock(OutboxStore.class);
        new InvoiceEventPublisher(outbox).onInvoiceEvent(new InvoiceEvent("invoice.created", "u", 1L, Map.of()));
        var envelope = ArgumentCaptor.forClass(Map.class);
        verify(outbox).add(eq("invoice.created"), eq("1"), envelope.capture());
        assertNotNull(envelope.getValue().get("eventId"));
    }

    @Test
    void outboxFailureSurfacesSoTheBusinessTransactionRollsBack() {
        var outbox = mock(OutboxStore.class);
        doThrow(new IllegalStateException("db")).when(outbox).add(anyString(), anyString(), any());
        assertThrows(IllegalStateException.class,
                () -> new InvoiceEventPublisher(outbox).onInvoiceEvent(new InvoiceEvent("invoice.created", "u", 1L, Map.of())));
    }

    @Test
    void envelopeKeepsContractShape() {
        var env = InvoiceEventPublisher.envelope(new InvoiceEvent("invoice.created", "u@x.com", 9L, Map.of("id", 9)));
        assertEquals(java.util.List.of("eventId", "eventType", "occurredAt", "actor", "entityType", "entityId", "data"),
                new java.util.ArrayList<>(env.keySet()));
        assertEquals("INVOICE", env.get("entityType"));
    }
}
