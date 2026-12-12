package com.financeai.invoice.infrastructure.messaging;

import com.financeai.invoice.application.InvoiceEvent;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Component
@RequiredArgsConstructor
public class InvoiceEventPublisher {

    private final OutboxStore outbox;

    /**
     * Writes the event to the outbox inside the business transaction (BEFORE_COMMIT), so the invoice change and its event
     * commit or roll back together; {@link OutboxRelay} delivers it to Kafka afterwards, retrying through broker outages.
     */
    @TransactionalEventListener(phase = TransactionPhase.BEFORE_COMMIT, fallbackExecution = true)
    public void onInvoiceEvent(InvoiceEvent event) {
        outbox.add(event.topic(), String.valueOf(event.invoiceId()), envelope(event));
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
