package com.financeai.payment.application;

import com.financeai.payment.application.dto.*;
import com.financeai.payment.domain.Payment;
import com.financeai.payment.domain.PaymentStatus;
import com.financeai.payment.infrastructure.messaging.PaymentEventPublisher;
import com.financeai.payment.infrastructure.persistence.PaymentRepository;
import jakarta.persistence.EntityNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;

@Slf4j
@Service
@Transactional(readOnly = true)
public class PaymentService {

    static final String SYSTEM_ACTOR = "payment-service";
    static final String INVALID_AMOUNT_REASON = "Invalid amount: must be greater than zero - payment not attempted";
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyyMMdd");

    private final PaymentRepository repo;
    private final PaymentEventPublisher events;
    private final BigDecimal limit;

    public PaymentService(PaymentRepository repo, PaymentEventPublisher events,
                          @Value("${payment.simulated-limit:50000.00}") BigDecimal limit) {
        this.repo = repo;
        this.events = events;
        this.limit = limit;
    }

    public PageResponse<PaymentResponse> list(PaymentStatus status, int page, int size) {
        var pageable = Paging.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt", "id"));
        var result = status == null ? repo.findAll(pageable) : repo.findByStatus(status, pageable);
        return PageResponse.from(result.map(PaymentResponse::from));
    }

    public PaymentResponse get(Long id) {
        return PaymentResponse.from(find(id));
    }

    public PaymentStats stats() {
        long completed = repo.countByStatus(PaymentStatus.COMPLETED);
        long failed = repo.countByStatus(PaymentStatus.FAILED);
        return new PaymentStats(repo.count(), completed, failed, repo.sumCompleted());
    }

    /** Simulated bank: pays the approved invoice unless it is invalid or exceeds the single-transaction limit. */
    @Transactional
    public void processApproved(ApprovedInvoice inv) {
        if (repo.existsByInvoiceId(inv.invoiceId())) {
            log.info("Payment for invoice {} already exists - skipping", inv.invoiceId());
            return;
        }
        if (inv.amount() == null) throw new IllegalArgumentException("APPROVED event without amount");
        var amount = inv.amount().setScale(2, java.math.RoundingMode.HALF_UP);
        if (amount.precision() > 14) throw new IllegalArgumentException("amount out of range for invoice " + inv.invoiceId());
        var payment = repo.saveAndFlush(Payment.builder()
                .invoiceId(inv.invoiceId())
                .invoiceNumber(truncate(inv.invoiceNumber(), 100))
                .vendorName(truncate(inv.vendorName(), 255))
                .amount(amount)
                .currency(currency(inv.currency()))
                .status(PaymentStatus.PROCESSING)
                .processedBy(SYSTEM_ACTOR)
                .build());
        payment.setReference("PAY-" + OffsetDateTime.now(ZoneOffset.UTC).format(DATE)
                + "-" + String.format("%06d", payment.getId()));

        if (amount.signum() <= 0) {
            // never pay zero/negative money; record the attempt as FAILED so it is visible
            payment.setStatus(PaymentStatus.FAILED);
            payment.setFailureReason(INVALID_AMOUNT_REASON);
        } else if (amount.compareTo(limit) > 0) {
            payment.setStatus(PaymentStatus.FAILED);
            payment.setFailureReason("Exceeds single-transaction limit of "
                    + String.format("%,.2f", limit) + " — CFO override required");
        } else {
            payment.setStatus(PaymentStatus.COMPLETED);
            payment.setCompletedAt(OffsetDateTime.now());
        }
        repo.save(payment);
        events.publish(payment, SYSTEM_ACTOR);
    }

    /** Manual override by CFO/ADMIN (role check is in SecurityConfig). */
    @Transactional
    public PaymentResponse retry(Long id, String actorEmail) {
        var payment = find(id);
        if (payment.getStatus() != PaymentStatus.FAILED) {
            throw new ConflictException("Only FAILED payments can be retried (current: " + payment.getStatus() + ")");
        }
        if (payment.getAmount().signum() <= 0) {
            throw new ConflictException("Payments with a non-positive amount can never be paid");
        }
        payment.setStatus(PaymentStatus.COMPLETED);
        payment.setFailureReason(null);
        payment.setProcessedBy(actorEmail);
        payment.setCompletedAt(OffsetDateTime.now());
        repo.save(payment);
        events.publish(payment, actorEmail);
        return PaymentResponse.from(payment);
    }

    private static String currency(String c) {
        return c != null && c.matches("[A-Za-z]{3}") ? c.toUpperCase() : "USD";
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }

    private Payment find(Long id) {
        return repo.findById(id).orElseThrow(() -> new EntityNotFoundException("Payment not found: " + id));
    }
}
