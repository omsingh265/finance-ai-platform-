package com.financeai.invoice.infrastructure.messaging;

import com.financeai.invoice.application.InvoiceEvent;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Component
@RequiredArgsConstructor
public class InvoiceEventPublisher {

    private final KafkaTemplate<String, Object> kafkaTemplate;

    /**
     * Runs after the DB commit, so a broker outage must not fail the request (the data is already saved):
     * it is logged instead. {@code approvedStaleCount} in /invoices/stats exposes events that never got through.
     */
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onInvoiceEvent(InvoiceEvent event) {
        var key = String.valueOf(event.invoiceId());
        try {
            kafkaTemplate.send(event.topic(), key, envelope(event))
                    .whenComplete((r, ex) -> {
                        if (ex != null) log.error("Failed to publish {} for invoice id={}", event.topic(), key, ex);
                        else log.debug("Published {} for invoice id={}", event.topic(), key);
                    });
        } catch (Exception e) {
            log.error("Could not hand {} for invoice id={} to Kafka (event lost)", event.topic(), key, e);
        }
    }

    static Map<String, Object> envelope(InvoiceEvent event) {
        var m = new LinkedHashMap<String, Object>();
        m.put("eventId", UUID.randomUUID().toString());
        m.put("eventType", event.topic());
        m.put("occurredAt", Instant.now().toString());
        m.put("actor", event.actor());
        m.put("entityType", "INVOICE");
        m.put("entityId", String.valueOf(event.invoiceId()));
        m.put("data", event.data());
        return m;
    }
}
