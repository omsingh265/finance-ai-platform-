package com.financeai.notification.infrastructure.messaging;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.financeai.notification.application.NotificationService;
import lombok.RequiredArgsConstructor;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class NotificationEventListener {

    private final NotificationService service;

    @KafkaListener(topics = {"invoice.created", "invoice.analyzed", "invoice.status_changed",
            "payment.completed", "payment.failed"})
    public void onEvent(ConsumerRecord<String, String> rec) throws JsonProcessingException {
        service.handleEvent(rec.topic(), rec.value(), "raw-" + rec.topic() + "-" + rec.partition() + "-" + rec.offset());
    }
}
