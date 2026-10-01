package com.financeai.invoice.infrastructure.persistence;

import com.financeai.invoice.domain.Invoice;
import com.financeai.invoice.domain.InvoiceStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

import java.time.OffsetDateTime;
import java.util.List;

public interface InvoiceRepository extends JpaRepository<Invoice, Long>, JpaSpecificationExecutor<Invoice> {

    /** One row per status: [status, count, sum(totalAmount)]. */
    @Query("select i.status, count(i), coalesce(sum(i.totalAmount), 0) from Invoice i group by i.status")
    List<Object[]> statusSummary();

    long countByRiskLevel(String riskLevel);

    long countByStatus(InvoiceStatus status);

    long countByStatusAndApprovedAtBefore(InvoiceStatus status, OffsetDateTime before);
}
