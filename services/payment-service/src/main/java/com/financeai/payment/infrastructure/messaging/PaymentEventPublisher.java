package com.financeai.payment.infrastructure.messaging;

import com.financeai.payment.domain.Payment;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Publishes payment.completed / payment.failed envelopes (CONTRACTS §3) after commit. */
@Slf4j
@Component
@RequiredArgsConstructor
public class PaymentEventPublisher {

    private final KafkaTemplate<String, Object> kafkaTemplate;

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

        String key = String.valueOf(p.getId());
        // After commit the payment is already saved, so a broker outage is logged, never thrown to the caller.
        Runnable send = () -> {
            try {
                kafkaTemplate.send(topic, key, envelope).whenComplete((r, ex) -> {
                    if (ex != null) log.error("Failed to publish {} for payment {}", topic, key, ex);
                    else log.info("Published {} for payment {}", topic, key);
                });
            } catch (Exception e) {
                log.error("Could not hand {} for payment {} to Kafka (event lost)", topic, key, e);
            }
        };

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    send.run();
                }
            });
        } else {
            send.run();
        }
    }
}
