package com.financeai.invoice.application;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ExtractionValidatorTest {

    private static ExtractedInvoice ex(String vendor, String number, String subtotal, String tax, String total,
                                       List<ExtractedInvoice.Line> lines) {
        return new ExtractedInvoice(vendor, number, LocalDate.of(2026, 1, 1), LocalDate.of(2026, 2, 1),
                subtotal == null ? null : new BigDecimal(subtotal), tax == null ? null : new BigDecimal(tax),
                total == null ? null : new BigDecimal(total), "usd", lines, 0.9);
    }

    @Test
    void truncatesLongTextAndNormalisesCurrency() {
        var out = ExtractionValidator.sanitize(ex("V".repeat(400), "N".repeat(300), "10", "1", "11", List.of(
                new ExtractedInvoice.Line("d".repeat(900), BigDecimal.ONE, BigDecimal.TEN, BigDecimal.TEN))));
        assertEquals(255, out.vendorName().length());
        assertEquals(100, out.invoiceNumber().length());
        assertEquals(500, out.lineItems().get(0).description().length());
        assertEquals("USD", out.currency());
    }

    @Test
    void negativeOrOversizedAmountsMakeExtractionUnusable() {
        assertNull(ExtractionValidator.sanitize(ex("V", "N", "-1", "0", "0", List.of())));
        assertNull(ExtractionValidator.sanitize(ex("V", "N", "1", "0", "1000000000000.00", List.of())));
        assertNull(ExtractionValidator.sanitize(ex("V", "N", "1", "0", "1E+400", List.of())));
        assertNotNull(ExtractionValidator.sanitize(ex("V", "N", "1", "0", "999999999999.99", List.of())));
    }

    @Test
    void badLinesMakeExtractionUnusable() {
        assertNull(ExtractionValidator.sanitize(ex("V", "N", "1", "0", "1", List.of(
                new ExtractedInvoice.Line("x", new BigDecimal("-2"), BigDecimal.ONE, BigDecimal.ONE)))));
        assertNull(ExtractionValidator.sanitize(ex("V", "N", "1", "0", "1", List.of(
                new ExtractedInvoice.Line("x", new BigDecimal("999999999"), new BigDecimal("999999999"), null)))));
    }

    @Test
    void limitsNumberOfLinesAndClampsConfidence() {
        var lines = java.util.Collections.nCopies(500,
                new ExtractedInvoice.Line("x", BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE));
        var in = new ExtractedInvoice("V", "N", null, null, null, null, null, "XX1", lines, 7.0);
        var out = ExtractionValidator.sanitize(in);
        assertEquals(200, out.lineItems().size());
        assertEquals(1.0, out.confidence());
        assertNull(out.currency());
    }

    @Test
    void nullStaysNull() {
        assertNull(ExtractionValidator.sanitize(null));
    }
}
