package com.financeai.invoice.domain;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.invoice.application.InvoiceMapper;
import com.financeai.invoice.application.InvoiceService;
import com.financeai.invoice.infrastructure.persistence.InvoiceRepository;
import jakarta.persistence.Version;
import org.hibernate.annotations.DynamicUpdate;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** The stale-write protection: @Version on the entity, and analysis writes never touch workflow columns. */
class InvoiceConcurrencyTest {

    @Test
    void entityIsVersionedAndUsesDynamicUpdate() throws Exception {
        assertNotNull(Invoice.class.getAnnotation(DynamicUpdate.class));
        assertNotNull(Invoice.class.getDeclaredField("version").getAnnotation(Version.class));
    }

    @Test
    void applyAnalysisOnlyTouchesRiskColumnsEvenOnStaleCopy() throws Exception {
        var json = new ObjectMapper();
        var repo = mock(InvoiceRepository.class);
        var service = new InvoiceService(repo, new InvoiceMapper(json), mock(ApplicationEventPublisher.class));

        // the consumer read the row while it was still PENDING ...
        var approvedAt = OffsetDateTime.now();
        var inv = Invoice.builder().id(7L).version(3L).invoiceNumber("I").vendorName("V")
                .status(InvoiceStatus.APPROVED).approvedBy("cfo@x.com").approvedAt(approvedAt)
                .paymentId(9L).totalAmount(new BigDecimal("10.00")).createdBy("x").build();
        when(repo.findById(7L)).thenReturn(Optional.of(inv));

        service.applyAnalysis(json.readTree("{\"invoiceId\":7,\"riskScore\":250,\"riskLevel\":\"bogus\",\"flags\":[]}"));

        assertEquals(InvoiceStatus.APPROVED, inv.getStatus());
        assertEquals("cfo@x.com", inv.getApprovedBy());
        assertEquals(approvedAt, inv.getApprovedAt());
        assertEquals(9L, inv.getPaymentId());
        assertEquals(3L, inv.getVersion(), "version is managed by Hibernate, never by the consumer");
        assertEquals(100, inv.getRiskScore());   // clamped
        assertNull(inv.getRiskLevel());          // unknown level rejected
        verify(repo).save(inv);
    }
}
