package com.financeai.invoice.application.dto;

import com.financeai.invoice.domain.InvoiceSource;
import com.financeai.invoice.domain.InvoiceStatus;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

public record InvoiceResponse(
        Long id,
        String invoiceNumber,
        Long vendorId,
        String vendorName,
        LocalDate issueDate,
        LocalDate dueDate,
        String currency,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal totalAmount,
        InvoiceStatus status,
        InvoiceSource source,
        String documentKey,
        Double extractionConfidence,
        Integer riskScore,
        String riskLevel,
        String aiSummary,
        List<Finding> riskFlags,
        Boolean complianceOk,
        List<Finding> complianceIssues,
        String rejectionReason,
        String approvedBy,
        OffsetDateTime approvedAt,
        OffsetDateTime paidAt,
        Long paymentId,
        List<ItemResponse> items,
        String createdBy,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt
) {
    public record Finding(String code, String severity, String message) {}

    public record ItemResponse(Long id, String description, BigDecimal quantity,
                               BigDecimal unitPrice, BigDecimal lineTotal) {}
}
