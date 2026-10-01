package com.financeai.audit.infrastructure.messaging;

import com.financeai.audit.application.AuditRecorder;
import lombok.RequiredArgsConstructor;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class AuditEventListener {

    private final AuditRecorder recorder;

    @KafkaListener(topics = {
            "vendor.created", "vendor.updated", "vendor.deleted",
            "invoice.created", "invoice.status_changed", "invoice.analyzed",
            "payment.completed", "payment.failed"})
    public void onEvent(ConsumerRecord<String, String> rec) {
        String fallbackId = "raw-" + rec.topic() + "-" + rec.partition() + "-" + rec.offset();
        recorder.record(rec.topic(), rec.key(), rec.value(), fallbackId);
    }
}
