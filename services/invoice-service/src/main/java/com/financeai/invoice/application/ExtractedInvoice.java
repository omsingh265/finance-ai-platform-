package com.financeai.invoice.application;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Parsed result of ai-service /ai/extract/invoice. Every field may be null. */
public record ExtractedInvoice(
        String vendorName,
        String invoiceNumber,
        LocalDate invoiceDate,
        LocalDate dueDate,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal totalAmount,
        String currency,
        List<Line> lineItems,
        Double confidence
) {
    public record Line(String description, BigDecimal quantity, BigDecimal unitPrice, BigDecimal total) {}
}
