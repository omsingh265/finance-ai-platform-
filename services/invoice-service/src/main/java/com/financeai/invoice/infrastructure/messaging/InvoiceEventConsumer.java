package com.financeai.invoice.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.invoice.application.InvoiceService;
import lombok.RequiredArgsConstructor;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Messages arrive as plain JSON strings; we parse the envelope ourselves (no type headers needed).
 * Malformed messages throw, so the error handler sends them to {@code <topic>.DLT} instead of dropping them.
 */
@Component
@RequiredArgsConstructor
public class InvoiceEventConsumer {

    private final InvoiceService invoiceService;
    private final ObjectMapper objectMapper;

    @KafkaListener(topics = "payment.completed")
    public void onPaymentCompleted(String message) throws JsonProcessingException {
        invoiceService.markPaid(dataOf(message, "payment.completed"));
    }

    @KafkaListener(topics = "invoice.analyzed")
    public void onInvoiceAnalyzed(String message) throws JsonProcessingException {
        invoiceService.applyAnalysis(dataOf(message, "invoice.analyzed"));
    }

    JsonNode dataOf(String message, String topic) throws JsonProcessingException {
        var data = objectMapper.readTree(message).path("data");
        if (!data.isObject()) throw new IllegalArgumentException(topic + " message has no data object");
        return data;
    }
}
