package com.financeai.invoice.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.invoice.application.InvoiceService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class InvoiceEventConsumerTest {

    InvoiceService service = mock(InvoiceService.class);
    InvoiceEventConsumer consumer = new InvoiceEventConsumer(service, new ObjectMapper());

    @Test
    void malformedJsonThrowsSoItCanBeDeadLettered() {
        assertThrows(JsonProcessingException.class, () -> consumer.onInvoiceAnalyzed("{not json"));
        assertThrows(JsonProcessingException.class, () -> consumer.onPaymentCompleted("garbage"));
        verifyNoInteractions(service);
    }

    @Test
    void envelopeWithoutDataObjectIsRejected() {
        assertThrows(IllegalArgumentException.class, () -> consumer.onPaymentCompleted("{\"eventId\":\"1\"}"));
        assertThrows(IllegalArgumentException.class, () -> consumer.onInvoiceAnalyzed("{\"data\":[1]}"));
        verifyNoInteractions(service);
    }

    @Test
    void validEnvelopeIsDispatched() throws Exception {
        consumer.onPaymentCompleted("{\"data\":{\"invoiceId\":1,\"paymentId\":2}}");
        verify(service).markPaid(any());
        consumer.onInvoiceAnalyzed("{\"data\":{\"invoiceId\":1}}");
        verify(service).applyAnalysis(any());
    }
}
