package com.financeai.payment;

import com.financeai.payment.application.ConflictException;
import com.financeai.payment.application.PaymentService;
import com.financeai.payment.application.dto.ApprovedInvoice;
import com.financeai.payment.domain.Payment;
import com.financeai.payment.domain.PaymentStatus;
import com.financeai.payment.infrastructure.messaging.InvoiceEventListener;
import com.financeai.payment.infrastructure.messaging.PaymentEventPublisher;
import com.financeai.payment.infrastructure.persistence.PaymentRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class PaymentServiceTest {

    PaymentRepository repo = mock(PaymentRepository.class);
    PaymentEventPublisher events = mock(PaymentEventPublisher.class);
    PaymentService service;

    @BeforeEach
    void setUp() {
        service = new PaymentService(repo, events, new BigDecimal("50000.00"));
        when(repo.saveAndFlush(any(Payment.class))).thenAnswer(i -> {
            Payment p = i.getArgument(0);
            p.setId(123L);
            return p;
        });
        when(repo.save(any(Payment.class))).thenAnswer(i -> i.getArgument(0));
    }

    private ApprovedInvoice invoice(String amount) {
        return new ApprovedInvoice(7L, "INV-1", "Acme", new BigDecimal(amount), "USD");
    }

    private Payment captureSaved() {
        var c = org.mockito.ArgumentCaptor.forClass(Payment.class);
        verify(repo).save(c.capture());
        return c.getValue();
    }

    @Test
    void underLimitCompletesWithReference() {
        service.processApproved(invoice("2889.00"));
        Payment p = captureSaved();
        assertEquals(PaymentStatus.COMPLETED, p.getStatus());
        assertNotNull(p.getCompletedAt());
        assertTrue(p.getReference().matches("PAY-\\d{8}-000123"), p.getReference());
        verify(events).publish(p, "payment-service");
    }

    @Test
    void exactlyAtLimitStillCompletes() {
        service.processApproved(invoice("50000.00"));
        assertEquals(PaymentStatus.COMPLETED, captureSaved().getStatus());
    }

    @Test
    void overLimitFails() {
        service.processApproved(invoice("75000"));
        Payment p = captureSaved();
        assertEquals(PaymentStatus.FAILED, p.getStatus());
        assertTrue(p.getFailureReason().contains("CFO override required"));
        assertNull(p.getCompletedAt());
    }

    @Test
    void existingPaymentIsSkipped() {
        when(repo.existsByInvoiceId(7L)).thenReturn(true);
        service.processApproved(invoice("100.00"));
        verify(repo, never()).saveAndFlush(any());
        verifyNoInteractions(events);
    }

    @Test
    void retryFailedCompletesWithCallerAsProcessor() {
        var p = Payment.builder().id(5L).invoiceId(1L).amount(new BigDecimal("75000.00"))
                .status(PaymentStatus.FAILED).failureReason("x").build();
        when(repo.findById(5L)).thenReturn(Optional.of(p));
        var res = service.retry(5L, "cfo@financeai.com");
        assertEquals(PaymentStatus.COMPLETED, res.status());
        assertEquals("cfo@financeai.com", res.processedBy());
        assertNull(res.failureReason());
        verify(events).publish(p, "cfo@financeai.com");
    }

    @Test
    void retryNonFailedIsRejected() {
        var p = Payment.builder().id(5L).status(PaymentStatus.COMPLETED).build();
        when(repo.findById(5L)).thenReturn(Optional.of(p));
        assertThrows(ConflictException.class, () -> service.retry(5L, "a@b.c"));
        verifyNoInteractions(events);
    }

    @Test
    void listenerActsOnlyOnApproved() throws Exception {
        var listener = new InvoiceEventListener(mock(PaymentService.class), new ObjectMapper());
        String tpl = "{\"data\":{\"invoiceId\":1,\"invoiceNumber\":\"I\",\"vendorName\":\"V\",\"totalAmount\":10.5,\"status\":\"%s\"}}";
        assertNull(listener.parseApproved(tpl.formatted("PENDING")));
        assertNull(listener.parseApproved(tpl.formatted("PAID")));
        assertThrows(com.fasterxml.jackson.core.JsonProcessingException.class, () -> listener.parseApproved("not json"));
        assertThrows(IllegalArgumentException.class, () -> listener.parseApproved(
                "{\"data\":{\"status\":\"APPROVED\",\"invoiceId\":1}}"));
        assertThrows(IllegalArgumentException.class, () -> listener.parseApproved(
                "{\"data\":{\"status\":\"APPROVED\",\"invoiceId\":1,\"totalAmount\":\"abc\"}}"));
        var ok = listener.parseApproved(tpl.formatted("APPROVED"));
        assertNotNull(ok);
        assertEquals(new BigDecimal("10.5"), ok.amount());
    }

    @Test
    void zeroOrNegativeAmountIsNeverPaid() {
        service.processApproved(invoice("0.00"));
        Payment p = captureSaved();
        assertEquals(PaymentStatus.FAILED, p.getStatus());
        assertTrue(p.getFailureReason().startsWith("Invalid amount"));
        assertNull(p.getCompletedAt());
        verify(events).publish(p, "payment-service");
    }

    @Test
    void negativeAmountIsNeverPaid() {
        service.processApproved(invoice("-25.00"));
        assertEquals(PaymentStatus.FAILED, captureSaved().getStatus());
    }

    @Test
    void absurdAmountIsRejectedForDeadLettering() {
        assertThrows(IllegalArgumentException.class, () -> service.processApproved(invoice("1E+20")));
        verify(repo, never()).saveAndFlush(any());
    }

    @Test
    void invalidPaymentCanNotBeForcedThroughByRetry() {
        var p = Payment.builder().id(5L).invoiceId(1L).amount(new BigDecimal("0.00"))
                .status(PaymentStatus.FAILED).failureReason("Invalid amount").build();
        when(repo.findById(5L)).thenReturn(Optional.of(p));
        assertThrows(ConflictException.class, () -> service.retry(5L, "cfo@x.com"));
        assertEquals(PaymentStatus.FAILED, p.getStatus());
        verifyNoInteractions(events);
    }

    @Test
    void entityIsVersionedForConcurrentRetries() throws Exception {
        assertNotNull(Payment.class.getAnnotation(org.hibernate.annotations.DynamicUpdate.class));
        assertNotNull(Payment.class.getDeclaredField("version").getAnnotation(jakarta.persistence.Version.class));
    }

    @Test
    void negativePageIsRejected() {
        assertThrows(com.financeai.payment.application.InvalidRequestException.class, () -> service.list(null, -1, 20));
    }
}
