package com.financeai.payment.infrastructure.messaging;

import com.financeai.payment.domain.Payment;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Publishes payment.completed / payment.failed envelopes (CONTRACTS §3) through the transactional outbox. */
@Component
@RequiredArgsConstructor
public class PaymentEventPublisher {

    private final OutboxStore outbox;

    /** @param actor "payment-service" for automatic processing, caller email for a manual retry */
    public void publish(Payment p, String actor) {
        String topic = switch (p.getStatus()) {
            case COMPLETED -> "payment.completed";
            case FAILED -> "payment.failed";
            default -> null;
        };
        if (topic == null) return;

        var data = new LinkedHashMap<String, Object>();
        data.put("paymentId", p.getId());
        data.put("invoiceId", p.getInvoiceId());
        data.put("invoiceNumber", p.getInvoiceNumber());
        data.put("vendorName", p.getVendorName());
        data.put("amount", p.getAmount());
        data.put("currency", p.getCurrency());
        data.put("reference", p.getReference());
        if (p.getStatus().name().equals("FAILED")) data.put("failureReason", p.getFailureReason());
        if (!"payment-service".equals(actor)) data.put("processedBy", p.getProcessedBy());

        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventId", UUID.randomUUID().toString());
        envelope.put("eventType", topic);
        envelope.put("occurredAt", Instant.now().toString());
        envelope.put("actor", actor);
        envelope.put("entityType", "PAYMENT");
        envelope.put("entityId", String.valueOf(p.getId()));
        envelope.put("data", data);

        // Same transaction as the payment row: both commit or neither does. OutboxRelay delivers it to Kafka.
        outbox.add(topic, String.valueOf(p.getId()), envelope);
    }
}
