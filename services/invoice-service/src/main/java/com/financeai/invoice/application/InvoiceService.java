package com.financeai.invoice.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.financeai.invoice.application.dto.CreateInvoiceRequest;
import com.financeai.invoice.application.dto.InvoiceResponse;
import com.financeai.invoice.application.dto.InvoiceStats;
import com.financeai.invoice.application.dto.InvoiceTrendPoint;
import com.financeai.invoice.application.dto.PageResponse;
import com.financeai.invoice.domain.*;
import com.financeai.invoice.infrastructure.persistence.InvoiceRepository;
import com.financeai.invoice.infrastructure.persistence.InvoiceSpecifications;
import jakarta.persistence.EntityNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.domain.Sort;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class InvoiceService {

    /** Invoices above this total need a CFO (or ADMIN) to approve. */
    public static final BigDecimal CFO_THRESHOLD = new BigDecimal("10000.00");
    /** APPROVED invoices older than this and still unpaid are reported as stale in /invoices/stats. */
    static final Duration STALE_APPROVED_AFTER = Duration.ofMinutes(10);
    private static final Set<String> CFO_ROLES = Set.of("CFO", "ADMIN");

    private final InvoiceRepository repository;
    private final InvoiceMapper mapper;
    private final ApplicationEventPublisher events;

    // ---------- queries ----------

    @Transactional(readOnly = true)
    public PageResponse<InvoiceResponse> list(InvoiceStatus status, Long vendorId, String riskLevel,
                                              String search, int page, int size) {
        var pageable = Paging.of(page, size,
                Sort.by(Sort.Direction.DESC, "createdAt").and(Sort.by(Sort.Direction.DESC, "id")));
        var result = repository.findAll(InvoiceSpecifications.filter(status, vendorId, riskLevel, search), pageable);
        return PageResponse.from(result.map(mapper::toResponse));
    }

    @Transactional(readOnly = true)
    public InvoiceResponse get(Long id) {
        return mapper.toResponse(find(id));
    }

    @Transactional(readOnly = true)
    public InvoiceStats stats() {
        long pending = 0, approved = 0, rejected = 0, paid = 0;
        BigDecimal total = BigDecimal.ZERO, paidAmt = BigDecimal.ZERO, pendingAmt = BigDecimal.ZERO;
        for (Object[] row : repository.statusSummary()) {
            var status = (InvoiceStatus) row[0];
            long count = (Long) row[1];
            var amount = (BigDecimal) row[2];
            total = total.add(amount);
            switch (status) {
                case PENDING -> { pending = count; pendingAmt = amount; }
                case APPROVED -> approved = count;
                case REJECTED -> rejected = count;
                case PAID -> { paid = count; paidAmt = amount; }
            }
        }
        return new InvoiceStats(pending + approved + rejected + paid, pending, approved, rejected, paid,
                total.setScale(2), paidAmt.setScale(2), pendingAmt.setScale(2),
                repository.countByRiskLevel("HIGH"),
                repository.countByStatusAndApprovedAtBefore(InvoiceStatus.APPROVED,
                        OffsetDateTime.now().minus(STALE_APPROVED_AFTER)),
                riskCounts());
    }

    private Map<String, Long> riskCounts() {
        var counts = new LinkedHashMap<String, Long>();
        for (var k : List.of("LOW", "MEDIUM", "HIGH", "UNSCORED")) counts.put(k, 0L);
        for (Object[] row : repository.riskSummary()) {
            var level = row[0] == null ? "UNSCORED" : row[0].toString();
            counts.merge(counts.containsKey(level) ? level : "UNSCORED", (Long) row[1], Long::sum);
        }
        return counts;
    }

    @Transactional(readOnly = true)
    public List<InvoiceTrendPoint> trend(int months) {
        return trend(months, YearMonth.now());
    }

    /** Oldest to newest, one point per month ending at {@code current}; months without invoices are zero. */
    List<InvoiceTrendPoint> trend(int months, YearMonth current) {
        int n = Math.max(1, Math.min(24, months));
        var first = current.minusMonths(n - 1L);
        var byMonth = new LinkedHashMap<YearMonth, Object[]>();
        for (Object[] row : repository.monthlyTrend(first.atDay(1))) {
            byMonth.put(YearMonth.of(((Number) row[0]).intValue(), ((Number) row[1]).intValue()), row);
        }
        var points = new java.util.ArrayList<InvoiceTrendPoint>(n);
        for (int k = 0; k < n; k++) {
            var ym = first.plusMonths(k);
            var row = byMonth.get(ym);
            points.add(row == null
                    ? new InvoiceTrendPoint(ym.toString(), 0, BigDecimal.ZERO.setScale(2), BigDecimal.ZERO.setScale(2))
                    : new InvoiceTrendPoint(ym.toString(), (Long) row[2],
                            ((BigDecimal) row[3]).setScale(2), ((BigDecimal) row[4]).setScale(2)));
        }
        return points;
    }

    // ---------- commands ----------

    @Transactional
    public InvoiceResponse create(CreateInvoiceRequest req, String actor) {
        if (req.dueDate().isBefore(req.issueDate())) throw new InvalidRequestException("dueDate must not be before issueDate");
        var invoice = Invoice.builder()
                .invoiceNumber(req.invoiceNumber().trim())
                .vendorId(req.vendorId())
                .vendorName(req.vendorName().trim())
                .issueDate(req.issueDate())
                .dueDate(req.dueDate())
                .currency(req.currency() == null ? "USD" : req.currency().toUpperCase())
                .source(InvoiceSource.MANUAL)
                .createdBy(actor)
                .build();
        for (var it : req.items()) {
            var lineTotal = lineTotal(it.quantity(), it.unitPrice());
            requireFitsMoney(lineTotal, "line total");
            invoice.addItem(InvoiceItem.builder()
                    .description(it.description())
                    .quantity(it.quantity())
                    .unitPrice(money(it.unitPrice()))
                    .lineTotal(lineTotal)
                    .build());
        }
        applyTotals(invoice, req.taxAmount());
        requireFitsMoney(invoice.getSubtotal(), "subtotal");
        requireFitsMoney(invoice.getTotalAmount(), "total");
        return saveNew(invoice, actor);
    }

    /**
     * Creates an invoice from an uploaded document. {@code extracted} may be null (extraction failed) and is
     * validated first: out-of-range AI output degrades to the UNPARSED invoice instead of a database error.
     */
    @Transactional
    public InvoiceResponse createFromUpload(ExtractedInvoice extracted, StoredDocument doc, Long vendorId, String actor) {
        var clean = ExtractionValidator.sanitize(extracted);
        if (extracted != null && clean == null) {
            log.warn("Extraction output failed validation, creating UNPARSED invoice for document {}", doc.key());
        }
        var ex = clean == null ? new ExtractedInvoice(null, null, null, null, null, null, null, null, null, 0.0) : clean;
        var invoice = Invoice.builder()
                .invoiceNumber(blank(ex.invoiceNumber()) ? "UNPARSED-" + UUID.randomUUID().toString().substring(0, 8)
                        : ex.invoiceNumber())
                .vendorId(vendorId)
                .vendorName(blank(ex.vendorName()) ? "Unknown vendor" : ex.vendorName())
                .issueDate(ex.invoiceDate())
                .dueDate(ex.dueDate())
                .currency(blank(ex.currency()) ? "USD" : ex.currency())
                .source(InvoiceSource.UPLOAD)
                .documentKey(doc.key())
                .documentName(doc.fileName())
                .documentContentType(doc.contentType())
                .extractionConfidence(ex.confidence() == null ? 0.0 : ex.confidence())
                .createdBy(actor)
                .build();
        if (ex.lineItems() != null) {
            for (var l : ex.lineItems()) {
                var qty = l.quantity() == null ? BigDecimal.ONE : l.quantity();
                var price = l.unitPrice() == null ? BigDecimal.ZERO : money(l.unitPrice());
                invoice.addItem(InvoiceItem.builder()
                        .description(blank(l.description()) ? "Item" : l.description())
                        .quantity(qty)
                        .unitPrice(price)
                        .lineTotal(l.total() != null ? money(l.total()) : lineTotal(qty, price))
                        .build());
            }
        }
        // Trust the document's own figures when present; otherwise derive from the lines.
        var itemsSum = money(invoice.getItems().stream().map(InvoiceItem::getLineTotal)
                .reduce(BigDecimal.ZERO, BigDecimal::add));
        var subtotal = ex.subtotal() != null ? money(ex.subtotal()) : itemsSum;
        var tax = ex.taxAmount() != null ? money(ex.taxAmount()) : BigDecimal.ZERO.setScale(2);
        var total = ex.totalAmount() != null ? money(ex.totalAmount()) : subtotal.add(tax);
        if (!fitsMoney(subtotal) || !fitsMoney(total)) {
            // sums of individually valid figures can still overflow: fall back to the unparsed shape
            log.warn("Derived totals out of range, creating UNPARSED invoice for document {}", doc.key());
            invoice.getItems().clear();
            invoice.setInvoiceNumber("UNPARSED-" + UUID.randomUUID().toString().substring(0, 8));
            invoice.setVendorName("Unknown vendor");
            invoice.setExtractionConfidence(0.0);
            subtotal = BigDecimal.ZERO.setScale(2);
            tax = BigDecimal.ZERO.setScale(2);
            total = BigDecimal.ZERO.setScale(2);
        }
        invoice.setSubtotal(subtotal);
        invoice.setTaxAmount(tax);
        invoice.setTotalAmount(total);
        return saveNew(invoice, actor);
    }

    @Transactional
    public InvoiceResponse approve(Long id, String actor, String role) {
        var invoice = find(id);
        requirePending(invoice, "approve");
        if (invoice.getTotalAmount().signum() <= 0) {
            throw new ConflictException("Cannot approve invoice " + id + ": total must be greater than zero");
        }
        if (invoice.getTotalAmount().compareTo(CFO_THRESHOLD) > 0 && !CFO_ROLES.contains(role)) {
            throw new AccessDeniedException(
                    "Invoices above " + CFO_THRESHOLD + " require CFO approval (your role: " + role + ")");
        }
        var previous = invoice.getStatus();
        invoice.setStatus(InvoiceStatus.APPROVED);
        invoice.setApprovedBy(actor);
        invoice.setApprovedAt(OffsetDateTime.now());
        publishStatusChanged(invoice, previous, actor, "Approved by " + actor);
        return mapper.toResponse(repository.save(invoice));
    }

    @Transactional
    public InvoiceResponse reject(Long id, String actor, String reason) {
        var invoice = find(id);
        requirePending(invoice, "reject");
        var previous = invoice.getStatus();
        invoice.setStatus(InvoiceStatus.REJECTED);
        invoice.setRejectionReason(reason);
        publishStatusChanged(invoice, previous, actor, reason);
        return mapper.toResponse(repository.save(invoice));
    }

    /** payment.completed consumer. Idempotent: only an APPROVED invoice moves to PAID. */
    @Transactional
    public void markPaid(JsonNode data) {
        var invoiceId = data.path("invoiceId").asLong(0);
        var invoice = repository.findById(invoiceId).orElse(null);
        if (invoice == null) {
            log.warn("payment.completed for unknown invoice {}", invoiceId);
            return;
        }
        if (invoice.getStatus() != InvoiceStatus.APPROVED) {
            log.info("payment.completed ignored: invoice {} is {}", invoiceId, invoice.getStatus());
            return;
        }
        var previous = invoice.getStatus();
        invoice.setStatus(InvoiceStatus.PAID);
        invoice.setPaidAt(OffsetDateTime.now());
        if (data.path("paymentId").canConvertToLong()) invoice.setPaymentId(data.path("paymentId").asLong());
        var ref = data.path("reference").asText("");
        publishStatusChanged(invoice, previous, "payment-service", ref.isEmpty() ? "Payment completed" : "Payment completed (" + ref + ")");
        repository.save(invoice);
    }

    /**
     * invoice.analyzed consumer. Touches only the AI columns (status, approval and payment fields are never
     * written here, and @DynamicUpdate limits the UPDATE to what changed). A concurrent approve/reject makes
     * this write fail on the @Version check; the exception propagates so the Kafka error handler retries it.
     */
    @Transactional
    public void applyAnalysis(JsonNode data) {
        var invoiceId = data.path("invoiceId").asLong(0);
        var invoice = repository.findById(invoiceId).orElse(null);
        if (invoice == null) {
            log.warn("invoice.analyzed for unknown invoice {}", invoiceId);
            return;
        }
        invoice.setRiskScore(data.hasNonNull("riskScore") ? Math.max(0, Math.min(100, data.get("riskScore").asInt())) : null);
        invoice.setRiskLevel(riskLevel(data));
        invoice.setAiSummary(data.hasNonNull("summary") ? data.get("summary").asText() : null);
        invoice.setRiskFlags(array(data.path("flags")));
        var compliance = data.path("compliance");
        invoice.setComplianceOk(compliance.hasNonNull("passed") ? compliance.get("passed").asBoolean() : null);
        invoice.setComplianceIssues(array(compliance.path("issues")));
        repository.save(invoice);
    }

    private static String riskLevel(JsonNode data) {
        if (!data.hasNonNull("riskLevel")) return null;
        var level = data.get("riskLevel").asText().toUpperCase();
        return Set.of("LOW", "MEDIUM", "HIGH").contains(level) ? level : null;
    }

    // ---------- helpers ----------

    static BigDecimal money(BigDecimal v) {
        return v.setScale(2, RoundingMode.HALF_UP);
    }

    static BigDecimal lineTotal(BigDecimal quantity, BigDecimal unitPrice) {
        return money(quantity.multiply(unitPrice));
    }

    static boolean fitsMoney(BigDecimal v) {
        return v.signum() >= 0 && v.compareTo(ExtractionValidator.MAX_MONEY) <= 0;
    }

    private static void requireFitsMoney(BigDecimal v, String what) {
        if (v.abs().compareTo(ExtractionValidator.MAX_MONEY) > 0) {
            throw new InvalidRequestException("Invoice " + what + " is too large");
        }
    }

    /** subtotal = sum of line totals; total = subtotal + tax. */
    static void applyTotals(Invoice invoice, BigDecimal taxAmount) {
        var subtotal = invoice.getItems().stream().map(InvoiceItem::getLineTotal)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        var tax = money(taxAmount == null ? BigDecimal.ZERO : taxAmount);
        invoice.setSubtotal(money(subtotal));
        invoice.setTaxAmount(tax);
        invoice.setTotalAmount(money(subtotal.add(tax)));
    }

    private InvoiceResponse saveNew(Invoice invoice, String actor) {
        var saved = repository.save(invoice);
        var data = new LinkedHashMap<String, Object>();
        data.put("id", saved.getId());
        data.put("invoiceNumber", saved.getInvoiceNumber());
        data.put("vendorId", saved.getVendorId());
        data.put("vendorName", saved.getVendorName());
        data.put("issueDate", saved.getIssueDate() == null ? null : saved.getIssueDate().toString());
        data.put("dueDate", saved.getDueDate() == null ? null : saved.getDueDate().toString());
        data.put("currency", saved.getCurrency());
        data.put("subtotal", saved.getSubtotal());
        data.put("taxAmount", saved.getTaxAmount());
        data.put("totalAmount", saved.getTotalAmount());
        data.put("status", saved.getStatus().name());
        data.put("source", saved.getSource().name());
        data.put("extractionConfidence", saved.getExtractionConfidence());
        events.publishEvent(new InvoiceEvent("invoice.created", actor, saved.getId(), data));
        return mapper.toResponse(saved);
    }

    private void publishStatusChanged(Invoice i, InvoiceStatus previous, String actor, String reason) {
        var data = new LinkedHashMap<String, Object>();
        data.put("invoiceId", i.getId());
        data.put("invoiceNumber", i.getInvoiceNumber());
        data.put("vendorId", i.getVendorId());
        data.put("vendorName", i.getVendorName());
        data.put("totalAmount", i.getTotalAmount());
        data.put("currency", i.getCurrency());
        data.put("previousStatus", previous.name());
        data.put("status", i.getStatus().name());
        data.put("reason", reason);
        events.publishEvent(new InvoiceEvent("invoice.status_changed", actor, i.getId(), data));
    }

    private void requirePending(Invoice invoice, String action) {
        if (invoice.getStatus() != InvoiceStatus.PENDING) {
            throw new ConflictException(
                    "Cannot " + action + " invoice " + invoice.getId() + ": status is " + invoice.getStatus() + ", expected PENDING");
        }
    }

    private Invoice find(Long id) {
        return repository.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Invoice not found: " + id));
    }

    private static String array(JsonNode node) {
        return node != null && node.isArray() ? node.toString() : "[]";
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    /** Where an uploaded file lives in object storage. */
    public record StoredDocument(String key, String fileName, String contentType) {}
}
