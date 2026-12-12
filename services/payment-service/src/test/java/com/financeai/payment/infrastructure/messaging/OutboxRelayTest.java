package com.financeai.payment.infrastructure.messaging;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class OutboxRelayTest {

    OutboxStore store = mock(OutboxStore.class);
    @SuppressWarnings("unchecked")
    KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
    OutboxRelay relay;

    @BeforeEach
    void setUp() {
        relay = new OutboxRelay(store, kafka, mock(PlatformTransactionManager.class), new ObjectMapper(), 50, 1000, 7);
    }

    private static OutboxStore.Row row(long id, String topic) {
        return new OutboxStore.Row(id, topic, String.valueOf(id), "{\"eventId\":\"e" + id + "\",\"data\":{\"amount\":10000.00}}");
    }

    @SuppressWarnings("unchecked")
    private static CompletableFuture<SendResult<String, Object>> ok() {
        return CompletableFuture.completedFuture(mock(SendResult.class));
    }

    @Test
    void publishesRowsInOrderAndMarksThemPublished() {
        when(store.lockBatch(50)).thenReturn(List.of(row(1, "a.created"), row(2, "a.updated")));
        when(kafka.send(anyString(), anyString(), any())).thenAnswer(i -> ok());

        assertEquals(2, relay.relayBatch());

        var inOrder = inOrder(kafka, store);
        inOrder.verify(kafka).send(eq("a.created"), eq("1"), any());
        inOrder.verify(kafka).send(eq("a.updated"), eq("2"), any());
        inOrder.verify(store).markPublished(List.of(1L, 2L));
    }

    @Test
    void keepsDecimalScaleOnTheWire() {
        when(store.lockBatch(50)).thenReturn(List.of(row(1, "a.created")));
        when(kafka.send(anyString(), anyString(), any())).thenAnswer(i -> ok());
        relay.relayBatch();
        var sent = ArgumentCaptor.forClass(Object.class);
        verify(kafka).send(eq("a.created"), eq("1"), sent.capture());
        assertEquals("10000.00", ((com.fasterxml.jackson.databind.JsonNode) sent.getValue()).get("data").get("amount").decimalValue().toPlainString());
    }

    @Test
    void stopsAtFirstFailureSoLaterRowsStayPendingAndOrderIsKept() {
        when(store.lockBatch(50)).thenReturn(List.of(row(1, "t"), row(2, "t"), row(3, "t")));
        when(kafka.send(eq("t"), eq("1"), any())).thenAnswer(i -> ok());
        when(kafka.send(eq("t"), eq("2"), any())).thenReturn(CompletableFuture.failedFuture(new RuntimeException("broker down")));

        assertEquals(1, relay.relayBatch());

        verify(store).markPublished(List.of(1L));
        verify(kafka, never()).send(eq("t"), eq("3"), any());
    }

    @Test
    void brokerThrowingSynchronouslyLeavesRowPendingWithoutThrowing() {
        when(store.lockBatch(50)).thenReturn(List.of(row(1, "t")));
        when(kafka.send(anyString(), anyString(), any())).thenThrow(new org.apache.kafka.common.KafkaException("down"));

        assertEquals(0, relay.relayBatch());
        verify(store).markPublished(List.of());
    }

    @Test
    void drainSwallowsStoreErrorsSoTheSchedulerKeepsRunning() {
        when(store.lockBatch(50)).thenThrow(new IllegalStateException("db down"));
        relay.drain();
        relay.drain();
        verify(store, times(2)).lockBatch(50);
    }

    @Test
    void purgeDropsOnlyOldPublishedRows() {
        when(store.purgePublishedOlderThan(Duration.ofDays(7))).thenReturn(3);
        relay.purge();
        verify(store).purgePublishedOlderThan(Duration.ofDays(7));
    }
}
