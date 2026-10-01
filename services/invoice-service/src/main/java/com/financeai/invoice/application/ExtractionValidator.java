package com.financeai.invoice.application;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * AI output is untrusted. Text is truncated to the column sizes, numbers are range-checked against
 * NUMERIC(14,2) / NUMERIC(12,3). Anything out of range makes the whole extraction unusable (null),
 * which the caller turns into the UNPARSED invoice instead of a database error.
 */
public final class ExtractionValidator {

    public static final int MAX_INVOICE_NUMBER = 100;
    public static final int MAX_VENDOR_NAME = 255;
    public static final int MAX_DESCRIPTION = 500;
    public static final int MAX_LINES = 200;
    /** Largest value that fits NUMERIC(14,2). */
    public static final BigDecimal MAX_MONEY = new BigDecimal("999999999999.99");
    private static final BigDecimal MAX_QUANTITY = new BigDecimal("999999999.999");

    private ExtractionValidator() {}

    /** @return a sanitized copy, or null when the extraction cannot be trusted. */
    public static ExtractedInvoice sanitize(ExtractedInvoice in) {
        if (in == null) return null;
        if (!validMoney(in.subtotal()) || !validMoney(in.taxAmount()) || !validMoney(in.totalAmount())) return null;

        var lines = new ArrayList<ExtractedInvoice.Line>();
        if (in.lineItems() != null) {
            for (var l : in.lineItems().subList(0, Math.min(in.lineItems().size(), MAX_LINES))) {
                if (!validMoney(l.unitPrice()) || !validMoney(l.total())) return null;
                if (l.quantity() != null
                        && (l.quantity().signum() <= 0 || l.quantity().compareTo(MAX_QUANTITY) > 0)) return null;
                if (l.quantity() != null && l.unitPrice() != null
                        && l.quantity().multiply(l.unitPrice()).compareTo(MAX_MONEY) > 0) return null;
                lines.add(new ExtractedInvoice.Line(truncate(l.description(), MAX_DESCRIPTION),
                        l.quantity(), l.unitPrice(), l.total()));
            }
        }
        var currency = in.currency() == null ? null : in.currency().trim().toUpperCase(Locale.ROOT);
        if (currency != null && !currency.matches("[A-Z]{3}")) currency = null;
        Double confidence = in.confidence() == null ? null : Math.max(0.0, Math.min(1.0, in.confidence()));

        return new ExtractedInvoice(truncate(in.vendorName(), MAX_VENDOR_NAME),
                truncate(in.invoiceNumber(), MAX_INVOICE_NUMBER),
                in.invoiceDate(), in.dueDate(), in.subtotal(), in.taxAmount(), in.totalAmount(),
                currency, List.copyOf(lines), confidence);
    }

    /** null = not provided (fine); otherwise must be >= 0 and fit NUMERIC(14,2) after rounding. */
    static boolean validMoney(BigDecimal v) {
        if (v == null) return true;
        if (v.signum() < 0) return false;
        if (v.precision() - v.scale() > 12) return false; // also keeps setScale below cheap for absurd exponents
        return v.setScale(2, java.math.RoundingMode.HALF_UP).compareTo(MAX_MONEY) <= 0;
    }

    static String truncate(String s, int max) {
        if (s == null) return null;
        var t = s.strip();
        return t.length() <= max ? t : t.substring(0, max);
    }
}
