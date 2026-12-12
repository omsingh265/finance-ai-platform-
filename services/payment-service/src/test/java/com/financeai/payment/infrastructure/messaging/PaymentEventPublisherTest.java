package com.financeai.payment.infrastructure.messaging;

import com.financeai.payment.domain.Payment;
import com.financeai.payment.domain.PaymentStatus;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class PaymentEventPublisherTest {

    private static Payment payment(PaymentStatus status) {
        return Payment.builder().id(1L).invoiceId(2L).amount(BigDecimal.TEN).status(status).build();
    }

    @Test
    @SuppressWarnings("unchecked")
    void completedPaymentIsWrittenToTheOutbox() {
        var outbox = mock(OutboxStore.class);
        new PaymentEventPublisher(outbox).publish(payment(PaymentStatus.COMPLETED), "payment-service");
        var envelope = ArgumentCaptor.forClass(Map.class);
        verify(outbox).add(eq("payment.completed"), eq("1"), envelope.capture());
        assertEquals("PAYMENT", envelope.getValue().get("entityType"));
        assertNotNull(envelope.getValue().get("eventId"));
    }

    @Test
    void failedPaymentUsesTheFailedTopic() {
        var outbox = mock(OutboxStore.class);
        new PaymentEventPublisher(outbox).publish(payment(PaymentStatus.FAILED), "payment-service");
        verify(outbox).add(eq("payment.failed"), eq("1"), any());
    }

    @Test
    void outboxFailureSurfacesSoTheTransactionRollsBack() {
        var outbox = mock(OutboxStore.class);
        doThrow(new IllegalStateException("db")).when(outbox).add(anyString(), anyString(), any());
        assertThrows(IllegalStateException.class,
                () -> new PaymentEventPublisher(outbox).publish(payment(PaymentStatus.COMPLETED), "payment-service"));
    }
}
