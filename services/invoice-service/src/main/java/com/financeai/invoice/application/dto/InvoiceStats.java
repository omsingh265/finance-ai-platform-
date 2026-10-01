package com.financeai.invoice.application.dto;

import java.math.BigDecimal;

/** {@code approvedStaleCount}: invoices APPROVED for more than 10 minutes that are still not PAID. */
public record InvoiceStats(
        long total, long pending, long approved, long rejected, long paid,
        BigDecimal totalAmount, BigDecimal paidAmount, BigDecimal pendingAmount,
        long highRisk, long approvedStaleCount
) {}
