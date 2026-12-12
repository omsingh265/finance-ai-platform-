package com.financeai.vendor.infrastructure.messaging;

import com.financeai.vendor.domain.Vendor;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Publishes the platform-wide event envelope (see CONTRACTS §3) through the transactional outbox. */
@Component
@RequiredArgsConstructor
public class VendorEventPublisher {

    private final OutboxStore outbox;

    public void publishCreated(Vendor vendor) {
        publish("vendor.created", vendor.getId(), vendorData(vendor));
    }

    public void publishUpdated(Vendor vendor) {
        publish("vendor.updated", vendor.getId(), vendorData(vendor));
    }

    public void publishDeleted(Long vendorId) {
        publish("vendor.deleted", vendorId, Map.of("id", vendorId));
    }

    /** No PII on the bus: email, phone, address and taxId stay in vendor-service (only the email domain is kept). */
    static Map<String, Object> vendorData(Vendor v) {
        var data = new LinkedHashMap<String, Object>();
        data.put("id", v.getId());
        data.put("name", v.getName());
        data.put("status", v.getStatus() == null ? null : v.getStatus().name());
        data.put("category", v.getCategory());
        data.put("emailDomain", emailDomain(v.getEmail()));
        return data;
    }

    static String emailDomain(String email) {
        if (email == null) return null;
        int at = email.lastIndexOf('@');
        return at < 0 || at == email.length() - 1 ? null : email.substring(at + 1).toLowerCase();
    }

    private void publish(String topic, Long vendorId, Map<String, Object> data) {
        // Actor is resolved now: the security context is not reliable inside the after-commit callback.
        var envelope = new LinkedHashMap<String, Object>();
        envelope.put("eventId", UUID.randomUUID().toString());
        envelope.put("eventType", topic);
        envelope.put("occurredAt", Instant.now().toString());
        envelope.put("actor", currentActor());
        envelope.put("entityType", "VENDOR");
        envelope.put("entityId", String.valueOf(vendorId));
        envelope.put("data", data);

        // Same transaction as the vendor row: both commit or neither does. OutboxRelay delivers it to Kafka.
        outbox.add(topic, String.valueOf(vendorId), envelope);
    }

    private String currentActor() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.isAuthenticated() && auth.getPrincipal() instanceof String email
                && !"anonymousUser".equals(email)) {
            return email;
        }
        return "system";
    }
}
