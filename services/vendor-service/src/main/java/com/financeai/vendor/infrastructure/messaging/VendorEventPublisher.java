package com.financeai.vendor.infrastructure.messaging;

import com.financeai.vendor.domain.Vendor;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

import java.util.Map;

@Slf4j
@Component
@RequiredArgsConstructor
public class VendorEventPublisher {

    private final KafkaTemplate<String, Object> kafkaTemplate;

    public void publishCreated(Vendor vendor) {
        publish("vendor.created", vendor);
    }

    public void publishUpdated(Vendor vendor) {
        publish("vendor.updated", vendor);
    }

    public void publishDeleted(Long vendorId) {
        kafkaTemplate.send("vendor.deleted", String.valueOf(vendorId),
                Map.of("vendorId", vendorId, "event", "vendor.deleted"))
                .whenComplete((r, ex) -> {
                    if (ex != null) log.error("Failed to publish vendor.deleted for id={}", vendorId, ex);
                    else log.debug("Published vendor.deleted for id={}", vendorId);
                });
    }

    private void publish(String topic, Vendor vendor) {
        kafkaTemplate.send(topic, String.valueOf(vendor.getId()), vendor)
                .whenComplete((r, ex) -> {
                    if (ex != null) log.error("Failed to publish {} for vendor id={}", topic, vendor.getId(), ex);
                    else log.debug("Published {} for vendor id={}", topic, vendor.getId());
                });
    }
}
