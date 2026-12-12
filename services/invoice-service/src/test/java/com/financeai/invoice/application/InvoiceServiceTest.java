package com.financeai.invoice.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.financeai.invoice.application.dto.CreateInvoiceRequest;
import com.financeai.invoice.domain.Invoice;
import com.financeai.invoice.domain.InvoiceStatus;
import com.financeai.invoice.infrastructure.persistence.InvoiceRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.access.AccessDeniedException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class InvoiceServiceTest {

    private final ObjectMapper json = new ObjectMapper();
    private InvoiceRepository repo;
    private ApplicationEventPublisher events;
    private InvoiceService service;

    @BeforeEach
    void setUp() {
        repo = mock(InvoiceRepository.class);
        events = mock(ApplicationEventPublisher.class);
        service = new InvoiceService(repo, new InvoiceMapper(json), events);
        when(repo.save(any(Invoice.class))).thenAnswer(inv -> {
            Invoice i = inv.getArgument(0);
            if (i.getId() == null) i.setId(1L);
            return i;
        });
    }

    private Invoice invoice(InvoiceStatus status, String total) {
        return Invoice.builder().id(7L).invoiceNumber("INV-7").vendorName("Acme").status(status)
                .totalAmount(new BigDecimal(total)).createdBy("x").build();
    }

    private InvoiceEvent lastEvent() {
        var c = ArgumentCaptor.forClass(InvoiceEvent.class);
        verify(events).publishEvent(c.capture());
        return c.getValue();
    }

    @Test
    void createComputesLineTotalsSubtotalAndTotal() {
        var req = new CreateInvoiceRequest("INV-1", null, "Acme", LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31),
                null, new BigDecimal("12.50"), List.of(
                new CreateInvoiceRequest.Item("Pens", new BigDecimal("3"), new BigDecimal("1.33")),
                new CreateInvoiceRequest.Item("Paper", new BigDecimal("2"), new BigDecimal("10.00"))));

        var res = service.create(req, "u@x.com");

        assertEquals(new BigDecimal("3.99"), res.items().get(0).lineTotal()); // 3 * 1.33 = 3.99
        assertEquals(new BigDecimal("23.99"), res.subtotal());
        assertEquals(new BigDecimal("12.50"), res.taxAmount());
        assertEquals(new BigDecimal("36.49"), res.totalAmount());
        assertEquals("USD", res.currency());
        assertEquals(InvoiceStatus.PENDING, res.status());
        assertEquals("invoice.created", lastEvent().topic());
    }

    @Test
    void approveOverThresholdNeedsCfoOrAdmin() {
        when(repo.findById(7L)).thenReturn(Optional.of(invoice(InvoiceStatus.PENDING, "10000.01")));
        assertThrows(AccessDeniedException.class, () -> service.approve(7L, "fm@x.com", "FINANCE_MANAGER"));
        verify(events, never()).publishEvent(any(Object.class));

        var res = service.approve(7L, "cfo@x.com", "CFO");
        assertEquals(InvoiceStatus.APPROVED, res.status());
        assertEquals("cfo@x.com", res.approvedBy());
        var e = lastEvent();
        assertEquals("invoice.status_changed", e.topic());
        assertEquals("PENDING", e.data().get("previousStatus"));
        assertEquals("APPROVED", e.data().get("status"));
    }

    @Test
    void approveAtThresholdIsAllowedForFinanceManager() {
        when(repo.findById(7L)).thenReturn(Optional.of(invoice(InvoiceStatus.PENDING, "10000.00")));
        assertEquals(InvoiceStatus.APPROVED, service.approve(7L, "fm@x.com", "FINANCE_MANAGER").status());
    }

    @Test
    void illegalTransitionsAreRejected() {
        when(repo.findById(7L)).thenReturn(Optional.of(invoice(InvoiceStatus.REJECTED, "10.00")));
        assertThrows(ConflictException.class, () -> service.approve(7L, "a", "ADMIN"));
        assertThrows(ConflictException.class, () -> service.reject(7L, "a", "no"));

        when(repo.findById(8L)).thenReturn(Optional.of(invoice(InvoiceStatus.APPROVED, "10.00")));
        assertThrows(ConflictException.class, () -> service.approve(8L, "a", "ADMIN"));
    }

    @Test
    void paymentCompletedMovesApprovedToPaid() throws Exception {
        var inv = invoice(InvoiceStatus.APPROVED, "100.00");
        when(repo.findById(7L)).thenReturn(Optional.of(inv));

        service.markPaid(json.readTree("{\"paymentId\":42,\"invoiceId\":7,\"reference\":\"PAY-1\"}"));

        assertEquals(InvoiceStatus.PAID, inv.getStatus());
        assertEquals(42L, inv.getPaymentId());
        assertNotNull(inv.getPaidAt());
        var e = lastEvent();
        assertEquals("payment-service", e.actor());
        assertEquals("APPROVED", e.data().get("previousStatus"));
        assertEquals("PAID", e.data().get("status"));
    }

    @Test
    void paymentCompletedIsIdempotentAndIgnoresNonApproved() throws Exception {
        var inv = invoice(InvoiceStatus.PAID, "100.00");
        when(repo.findById(7L)).thenReturn(Optional.of(inv));
        service.markPaid(json.readTree("{\"paymentId\":42,\"invoiceId\":7}"));
        service.markPaid(json.readTree("{\"paymentId\":1,\"invoiceId\":999}")); // unknown id
        verify(events, never()).publishEvent(any(Object.class));
    }

    @Test
    void analyzedEventIsMappedOntoInvoice() throws Exception {
        var inv = invoice(InvoiceStatus.PENDING, "100.00");
        when(repo.findById(7L)).thenReturn(Optional.of(inv));
        var data = json.readTree("""
                {"invoiceId":7,"riskScore":85,"riskLevel":"high",
                 "flags":[{"code":"DUPLICATE_INVOICE","severity":"HIGH","message":"dup"}],
                 "compliance":{"passed":false,"issues":[{"code":"MISSING_FIELDS","severity":"HIGH","message":"m"}]},
                 "summary":"Looks risky","model":"mock"}""");

        service.applyAnalysis(data);
        service.applyAnalysis(data); // replay is harmless

        assertEquals(85, inv.getRiskScore());
        assertEquals("HIGH", inv.getRiskLevel());
        assertEquals("Looks risky", inv.getAiSummary());
        assertFalse(inv.getComplianceOk());
        var res = new InvoiceMapper(json).toResponse(inv);
        assertEquals("DUPLICATE_INVOICE", res.riskFlags().get(0).code());
        assertEquals("MISSING_FIELDS", res.complianceIssues().get(0).code());
    }

    @Test
    void analyzedEventForUnknownInvoiceIsIgnored() throws Exception {
        when(repo.findById(anyLong())).thenReturn(Optional.empty());
        service.applyAnalysis(json.readTree("{\"invoiceId\":99,\"riskScore\":1}"));
        verify(repo, never()).save(any());
    }

    @Test
    void approveRejectsZeroOrNegativeTotals() {
        when(repo.findById(7L)).thenReturn(Optional.of(invoice(InvoiceStatus.PENDING, "0.00")));
        assertThrows(ConflictException.class, () -> service.approve(7L, "cfo@x.com", "CFO"));
        when(repo.findById(8L)).thenReturn(Optional.of(invoice(InvoiceStatus.PENDING, "-5.00")));
        assertThrows(ConflictException.class, () -> service.approve(8L, "cfo@x.com", "CFO"));
        verify(events, never()).publishEvent(any(Object.class));
    }

    @Test
    void outOfRangeExtractionFallsBackToUnparsedInsteadOfFailing() {
        var bad = new ExtractedInvoice("Acme", "INV-9", null, null, new BigDecimal("5"), BigDecimal.ZERO,
                new BigDecimal("99999999999999999.00"), "USD", List.of(), 0.9);
        var res = service.createFromUpload(bad, new InvoiceService.StoredDocument("k", "f.txt", "text/plain"), null, "u");
        assertTrue(res.invoiceNumber().startsWith("UNPARSED-"));
        assertEquals("Unknown vendor", res.vendorName());
        assertEquals(0, res.totalAmount().signum());
        assertEquals(0.0, res.extractionConfidence());
    }

    @Test
    void longExtractedTextIsTruncatedBeforePersisting() {
        var ex = new ExtractedInvoice("V".repeat(500), "N".repeat(500), null, null, new BigDecimal("5"),
                BigDecimal.ZERO, new BigDecimal("5"), "EUR", List.of(), 0.5);
        var res = service.createFromUpload(ex, new InvoiceService.StoredDocument("k", "f.txt", "text/plain"), null, "u");
        assertEquals(100, res.invoiceNumber().length());
        assertEquals(255, res.vendorName().length());
        assertEquals("EUR", res.currency());
    }

    @Test
    void manualCreateRejectsDueDateBeforeIssueDateAndOverflowingTotals() {
        var early = new CreateInvoiceRequest("I", null, "V", LocalDate.of(2026, 2, 1), LocalDate.of(2026, 1, 1), null, null,
                List.of(new CreateInvoiceRequest.Item("x", BigDecimal.ONE, BigDecimal.ONE)));
        assertThrows(InvalidRequestException.class, () -> service.create(early, "u"));
        var huge = new CreateInvoiceRequest("I", null, "V", LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 2), null, null,
                List.of(new CreateInvoiceRequest.Item("x", new BigDecimal("999999999"), new BigDecimal("9999999999.99"))));
        assertThrows(InvalidRequestException.class, () -> service.create(huge, "u"));
    }

    @Test
    void statsReportStaleApprovedCount() {
        when(repo.statusSummary()).thenReturn(List.<Object[]>of(
                new Object[]{InvoiceStatus.APPROVED, 3L, new BigDecimal("30.00")}));
        when(repo.countByStatusAndApprovedAtBefore(eq(InvoiceStatus.APPROVED), any())).thenReturn(2L);
        var stats = service.stats();
        assertEquals(3, stats.approved());
        assertEquals(2, stats.approvedStaleCount());
        assertEquals(0L, stats.riskCounts().get("UNSCORED"));
    }

    @Test
    void statsReportRiskCountsWithUnscoredAndAllKeys() {
        when(repo.riskSummary()).thenReturn(List.<Object[]>of(
                new Object[]{"HIGH", 2L}, new Object[]{null, 5L}, new Object[]{"LOW", 1L}));
        var counts = service.stats().riskCounts();
        assertEquals(java.util.Map.of("LOW", 1L, "MEDIUM", 0L, "HIGH", 2L, "UNSCORED", 5L), counts);
        assertEquals(List.of("LOW", "MEDIUM", "HIGH", "UNSCORED"), List.copyOf(counts.keySet()));
    }

    @Test
    void trendFillsGapsAndOrdersOldestToNewest() {
        var current = java.time.YearMonth.of(2026, 5);
        when(repo.monthlyTrend(LocalDate.of(2026, 1, 1))).thenReturn(List.<Object[]>of(
                new Object[]{2026, 5, 3L, new BigDecimal("100.5"), new BigDecimal("20")},
                new Object[]{2026, 2, 1L, new BigDecimal("10"), new BigDecimal("0")}));
        var points = service.trend(5, current);
        assertEquals(List.of("2026-01", "2026-02", "2026-03", "2026-04", "2026-05"),
                points.stream().map(p -> p.month()).toList());
        assertEquals(0, points.get(0).count());
        assertEquals(0, points.get(2).totalAmount().signum());
        assertEquals(1, points.get(1).count());
        assertEquals(new BigDecimal("100.50"), points.get(4).totalAmount());
        assertEquals(new BigDecimal("20.00"), points.get(4).paidAmount());
    }

    @Test
    void trendClampsMonthsToOneAndTwentyFour() {
        var current = java.time.YearMonth.of(2026, 5);
        assertEquals(24, service.trend(500, current).size());
        verify(repo).monthlyTrend(LocalDate.of(2024, 6, 1));
        var one = service.trend(-3, current);
        assertEquals(1, one.size());
        assertEquals("2026-05", one.get(0).month());
    }

    @Test
    void trendQueriesRepositoryOnceNoPerMonthLookups() {
        service.trend(6, java.time.YearMonth.of(2026, 5));
        verify(repo, times(1)).monthlyTrend(any());
        verifyNoMoreInteractions(repo);
    }
}
