package com.financeai.invoice.infrastructure.messaging;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.JsonNodeFeature;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Publishes outbox rows to Kafka in insertion order. A row is marked published only after the broker acknowledged it, and
 * the relay stops at the first failure so ordering per key is kept. A crash between the ack and the commit re-sends the
 * row, which is why every consumer is idempotent on {@code eventId} (at-least-once).
 */
@Slf4j
@Component
public class OutboxRelay {

    private final OutboxStore store;
    private final KafkaTemplate<String, Object> kafka;
    private final TransactionTemplate tx;
    private final ObjectMapper json;
    private final int batchSize;
    private final long sendTimeoutMs;
    private final Duration retention;
    private final AtomicBoolean running = new AtomicBoolean();

    public OutboxRelay(OutboxStore store, KafkaTemplate<String, Object> kafka, PlatformTransactionManager txManager,
                       ObjectMapper json,
                       @Value("${outbox.relay.batch-size:50}") int batchSize,
                       @Value("${outbox.relay.send-timeout-ms:5000}") long sendTimeoutMs,
                       @Value("${outbox.retention-days:7}") int retentionDays) {
        this.store = store;
        this.kafka = kafka;
        this.tx = new TransactionTemplate(txManager);
        // keep 10000.00 as 10000.00 on the wire instead of 10000.0
        this.json = json.copy().enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .configure(JsonNodeFeature.STRIP_TRAILING_BIGDECIMAL_ZEROES, false);
        this.batchSize = batchSize;
        this.sendTimeoutMs = sendTimeoutMs;
        this.retention = Duration.ofDays(retentionDays);
    }

    @Scheduled(fixedDelayString = "${outbox.relay.delay-ms:1000}")
    public void drain() {
        if (!running.compareAndSet(false, true)) return;
        try {
            int sent;
            do {
                sent = relayBatch();
            } while (sent == batchSize);
        } catch (Exception e) {
            log.warn("Outbox relay pass failed, will retry: {}", e.toString());
        } finally {
            running.set(false);
        }
    }

    /** @return how many rows were published in this batch */
    int relayBatch() {
        Integer sent = tx.execute(status -> {
            List<OutboxStore.Row> rows = store.lockBatch(batchSize);
            List<Long> done = new ArrayList<>();
            for (var row : rows) {
                try {
                    JsonNode payload = json.readTree(row.payload());
                    kafka.send(row.topic(), row.key(), payload).get(sendTimeoutMs, TimeUnit.MILLISECONDS);
                    done.add(row.id());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (Exception e) {
                    log.warn("Outbox: could not publish {} (row {}), {} row(s) wait; retrying: {}",
                            row.topic(), row.id(), rows.size() - done.size(), e.toString());
                    break;
                }
            }
            store.markPublished(done);
            return done.size();
        });
        return sent == null ? 0 : sent;
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 3_600_000)
    public void purge() {
        try {
            int n = store.purgePublishedOlderThan(retention);
            if (n > 0) log.info("Outbox: purged {} published row(s) older than {}", n, retention);
        } catch (Exception e) {
            log.warn("Outbox purge failed: {}", e.toString());
        }
    }
}
