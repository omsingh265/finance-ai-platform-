package com.financeai.invoice.application.dto;

import java.math.BigDecimal;

/** One calendar month of invoices (by issue date, REJECTED excluded). {@code month} is formatted yyyy-MM. */
public record InvoiceTrendPoint(String month, long count, BigDecimal totalAmount, BigDecimal paidAmount) {}
