package com.financeai.payment.application.dto;

import com.financeai.payment.domain.Payment;
import com.financeai.payment.domain.PaymentStatus;

import java.math.BigDecimal;
import java.time.OffsetDateTime;

public record PaymentResponse(
        Long id, Long invoiceId, String invoiceNumber, String vendorName,
        BigDecimal amount, String currency, PaymentStatus status, String reference,
        String failureReason, String processedBy, OffsetDateTime createdAt, OffsetDateTime completedAt) {

    public static PaymentResponse from(Payment p) {
        return new PaymentResponse(p.getId(), p.getInvoiceId(), p.getInvoiceNumber(), p.getVendorName(),
                p.getAmount(), p.getCurrency(), p.getStatus(), p.getReference(),
                p.getFailureReason(), p.getProcessedBy(), p.getCreatedAt(), p.getCompletedAt());
    }
}
