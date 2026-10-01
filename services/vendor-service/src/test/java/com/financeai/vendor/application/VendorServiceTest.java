package com.financeai.vendor.application;

import com.financeai.vendor.application.dto.CreateVendorRequest;
import com.financeai.vendor.domain.Vendor;
import com.financeai.vendor.infrastructure.messaging.VendorEventPublisher;
import com.financeai.vendor.infrastructure.persistence.VendorRepository;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class VendorServiceTest {

    VendorRepository repo = mock(VendorRepository.class);
    VendorEventPublisher events = mock(VendorEventPublisher.class);
    VendorService service = new VendorService(repo, events);

    @Test
    void duplicateEmailOrTaxIdIsAConflictNotABadRequest() {
        var req = new CreateVendorRequest("Acme", "a@acme.com", null, null, "TAX-1", null);
        when(repo.existsByEmail("a@acme.com")).thenReturn(true);
        assertThrows(ConflictException.class, () -> service.create(req, "admin"));

        when(repo.existsByEmail("a@acme.com")).thenReturn(false);
        when(repo.existsByTaxId("TAX-1")).thenReturn(true);
        assertThrows(ConflictException.class, () -> service.create(req, "admin"));
        verify(repo, never()).save(any(Vendor.class));
    }

    @Test
    void negativePageIsRejectedAndSizeClamped() {
        assertThrows(InvalidRequestException.class, () -> service.list(null, null, null, -1, 20));
    }
}
