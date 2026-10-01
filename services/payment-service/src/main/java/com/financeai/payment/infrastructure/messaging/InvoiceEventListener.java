package com.financeai.payment.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.payment.application.PaymentService;
import com.financeai.payment.application.dto.ApprovedInvoice;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;

@Slf4j
@Component
@RequiredArgsConstructor
public class InvoiceEventListener {

    private final PaymentService paymentService;
    private final ObjectMapper mapper;

    /** Malformed messages throw, so the error handler dead-letters them instead of losing an approved payment. */
    @KafkaListener(topics = "invoice.status_changed")
    public void onStatusChanged(String message) throws JsonProcessingException {
        ApprovedInvoice invoice = parseApproved(message);
        if (invoice != null) paymentService.processApproved(invoice);
    }

    /** Returns null unless the message is an envelope with data.status == APPROVED. */
    public ApprovedInvoice parseApproved(String message) throws JsonProcessingException {
        JsonNode data = mapper.readTree(message).path("data");
        if (!"APPROVED".equals(data.path("status").asText())) return null;
        if (!data.hasNonNull("invoiceId") || !data.hasNonNull("totalAmount")) {
            throw new IllegalArgumentException("APPROVED event without invoiceId/totalAmount");
        }
        return new ApprovedInvoice(data.get("invoiceId").asLong(),
                data.path("invoiceNumber").asText(null),
                data.path("vendorName").asText(null),
                new BigDecimal(data.get("totalAmount").asText()),
                data.path("currency").asText("USD"));
    }
}
