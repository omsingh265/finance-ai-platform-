package com.financeai.invoice.infrastructure.persistence;

import com.financeai.invoice.domain.Invoice;
import com.financeai.invoice.domain.InvoiceStatus;
import org.springframework.data.jpa.domain.Specification;

/** Composable filters; null arguments are ignored. */
public final class InvoiceSpecifications {

    private InvoiceSpecifications() {}

    public static Specification<Invoice> filter(InvoiceStatus status, Long vendorId, String riskLevel, String search) {
        return Specification.<Invoice>where(null)
                .and(status == null ? null : (r, q, cb) -> cb.equal(r.get("status"), status))
                .and(vendorId == null ? null : (r, q, cb) -> cb.equal(r.get("vendorId"), vendorId))
                .and(blank(riskLevel) ? null : (r, q, cb) -> cb.equal(r.get("riskLevel"), riskLevel.trim().toUpperCase()))
                .and(blank(search) ? null : (r, q, cb) -> {
                    String like = "%" + escapeLike(search.trim().toLowerCase()) + "%";
                    return cb.or(cb.like(cb.lower(r.get("invoiceNumber")), like, '\\'),
                                 cb.like(cb.lower(r.get("vendorName")), like, '\\'));
                });
    }

    /** User input must not act as LIKE wildcards. */
    static String escapeLike(String s) {
        return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }
}
