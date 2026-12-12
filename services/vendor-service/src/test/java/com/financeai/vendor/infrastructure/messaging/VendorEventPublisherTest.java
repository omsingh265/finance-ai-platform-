package com.financeai.vendor.infrastructure.messaging;

import com.financeai.vendor.domain.Vendor;
import com.financeai.vendor.domain.VendorStatus;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class VendorEventPublisherTest {

    private static Vendor vendor() {
        return Vendor.builder().id(9L).name("Acme").email("Billing@Acme.com").phone("+1 555 0100")
                .address("1 Main St").taxId("US-111111111").category("Office").status(VendorStatus.ACTIVE)
                .createdBy("admin").build();
    }

    @Test
    void eventDataCarriesNoPii() {
        var data = VendorEventPublisher.vendorData(vendor());
        assertEquals(java.util.Set.of("id", "name", "status", "category", "emailDomain"), data.keySet());
        assertEquals("acme.com", data.get("emailDomain"));
        assertFalse(data.toString().contains("Billing"));
        assertFalse(data.toString().contains("555"));
        assertFalse(data.toString().contains("US-111111111"));
        assertFalse(data.toString().contains("Main St"));
    }

    @Test
    void emailDomainHandlesOddInput() {
        assertNull(VendorEventPublisher.emailDomain(null));
        assertNull(VendorEventPublisher.emailDomain("no-at-sign"));
        assertNull(VendorEventPublisher.emailDomain("trailing@"));
    }

    @Test
    void createdEventIsWrittenToTheOutbox() {
        var outbox = mock(OutboxStore.class);
        new VendorEventPublisher(outbox).publishCreated(vendor());
        verify(outbox).add(eq("vendor.created"), eq("9"), any());
    }

    @Test
    void outboxFailureSurfacesSoTheTransactionRollsBack() {
        var outbox = mock(OutboxStore.class);
        doThrow(new IllegalStateException("db")).when(outbox).add(anyString(), anyString(), any());
        assertThrows(IllegalStateException.class, () -> new VendorEventPublisher(outbox).publishDeleted(9L));
    }
}
